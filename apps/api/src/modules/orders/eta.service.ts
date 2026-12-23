import { prisma } from '../../config/prisma.js';

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Multiplicador de trânsito baseado no horário e dia da semana:
 * sempre adiciona uma folga conservadora para trânsito, semáforos e imprevistos.
 */
export function getTrafficMultiplier(now = new Date()): number {
  const hour = now.getHours() + now.getMinutes() / 60;
  const day = now.getDay(); // 0=Dom, 5=Sex, 6=Sab
  const isWeekendPeak = day === 0 || day === 5 || day === 6;

  // Pico noturno de delivery (18h30 às 22h30)
  if (hour >= 18.5 && hour <= 22.5) {
    return isWeekendPeak ? 1.28 : 1.22;
  }
  // Pico de almoço (11h30 às 14h00)
  if (hour >= 11.5 && hour <= 14.0) {
    return 1.2;
  }
  // Horário normal: ainda mantém folga de +15% contra trânsito/semáforo
  return 1.15;
}

export interface RouteEtaResult {
  distanceKm: number | null;
  rawTransitMin: number;
  trafficBufferMin: number;
  estimatedDeliveryMinutes: number;
  estimatedArrivalAt: Date;
}

/**
 * Calcula a estimativa de entrega a partir do momento em que o motoboy confirma a saída,
 * aplicando folga extra de trânsito (ex.: rota de 40–50 min ganha folga de +8 a +14 min).
 */
export function computeRouteEtaWithTraffic(params: {
  courierLat: number;
  courierLng: number;
  customerLat?: number | null;
  customerLng?: number | null;
  fallbackTransitMin?: number;
  now?: Date;
}): RouteEtaResult {
  const now = params.now ?? new Date();
  const trafficMult = getTrafficMultiplier(now);

  let distanceKm: number | null = null;
  let rawTransitMin = Math.max(10, Math.round(params.fallbackTransitMin ?? 22));

  if (
    typeof params.customerLat === 'number' &&
    typeof params.customerLng === 'number' &&
    Number.isFinite(params.customerLat) &&
    Number.isFinite(params.customerLng)
  ) {
    const straightKm = haversineKm(
      params.courierLat,
      params.courierLng,
      params.customerLat,
      params.customerLng
    );
    // Fator de sinuosidade urbana (~1.32x sobre a linha reta)
    const roadKm = Math.max(0.4, straightKm * 1.32);
    distanceKm = Math.round(roadKm * 10) / 10;

    // Velocidade média urbana de motoboy (~20 km/h no pico, ~25 km/h fora de pico)
    const avgSpeedKmh = trafficMult >= 1.22 ? 20 : 25;
    rawTransitMin = Math.max(5, Math.round((roadKm / avgSpeedKmh) * 60));
  }

  // Folga de trânsito proporcional + margem fixa de 4 min (entrega no portão/semáforos)
  const trafficBufferMin = Math.max(4, Math.round(rawTransitMin * (trafficMult - 1)) + 4);
  const estimatedDeliveryMinutes = rawTransitMin + trafficBufferMin;
  const estimatedArrivalAt = new Date(now.getTime() + estimatedDeliveryMinutes * 60_000);

  return {
    distanceKm,
    rawTransitMin,
    trafficBufferMin,
    estimatedDeliveryMinutes,
    estimatedArrivalAt,
  };
}

export interface StoreDynamicEta {
  estimatedMinutesMin: number;
  estimatedMinutesMax: number;
  avgKitchenPrepMin: number;
  avgDeliveryTransitMin: number;
  trafficBufferMin: number;
  activeKitchenQueue: number;
  loadLevel: 'NORMAL' | 'MODERATE' | 'HIGH';
  updatedAt: string;
}

function roundTo5(val: number): number {
  return Math.max(15, Math.round(val / 5) * 5);
}

/**
 * Calcula continuamente o tempo médio real do restaurante combinando:
 * 1) Média real dos últimos pedidos na chapa (aceite -> preparo -> pronto)
 * 2) Média real de trânsito das entregas recentes (saída -> conclusão)
 * 3) Fila atual ativa na cozinha + pedidos aguardando motoboy
 * 4) Folga automática de trânsito para não prometer prazo menor que o real
 */
export async function computeStoreDynamicEta(
  tenantId: string,
  baselineMin: number,
  baselineMax: number
): Promise<StoreDynamicEta> {
  const now = new Date();
  const since = new Date(now.getTime() - 6 * 60 * 60 * 1000); // últimas 6 horas

  const [recentOrders, activeKitchenQueue, readyWaiting] = await Promise.all([
    prisma.order.findMany({
      where: {
        tenantId,
        createdAt: { gte: since },
        status: { not: 'CANCELED' },
      },
      select: {
        createdAt: true,
        paidAt: true,
        kitchenStartedAt: true,
        readyAt: true,
        dispatchedAt: true,
        completedAt: true,
        channel: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.order.count({
      where: { tenantId, status: { in: ['PAID', 'IN_KITCHEN'] } },
    }),
    prisma.order.count({
      where: { tenantId, channel: 'DELIVERY', status: 'READY' },
    }),
  ]);

  const prepSamples: number[] = [];
  const transitSamples: number[] = [];

  for (const o of recentOrders) {
    const prepStart = o.kitchenStartedAt ?? o.paidAt ?? o.createdAt;
    if (o.readyAt && prepStart) {
      const diffMin = (o.readyAt.getTime() - prepStart.getTime()) / 60_000;
      if (diffMin >= 2 && diffMin <= 120) prepSamples.push(diffMin);
    }
    if (o.channel === 'DELIVERY' && o.dispatchedAt && o.completedAt) {
      const diffMin = (o.completedAt.getTime() - o.dispatchedAt.getTime()) / 60_000;
      if (diffMin >= 3 && diffMin <= 120) transitSamples.push(diffMin);
    }
  }

  const baseMid = Math.max(25, Math.round((baselineMin + baselineMax) / 2));
  const basePrep = Math.max(10, Math.round(baseMid * 0.45));
  const baseTransit = Math.max(12, Math.round(baseMid * 0.55));

  // Pondera amostra real com baseline para suavizar quando há poucos pedidos no turno
  const blend = (samples: number[], fallback: number): number => {
    if (samples.length === 0) return fallback;
    const avg = samples.reduce((s, v) => s + v, 0) / samples.length;
    const weight = Math.min(1, samples.length / 5);
    return Math.round(avg * weight + fallback * (1 - weight));
  };

  const avgKitchenPrepMin = blend(prepSamples, basePrep);
  const avgDeliveryTransitMin = blend(transitSamples, baseTransit);

  // Acréscimo real por congestionamento da fila na chapa e despacho
  const queueDelayMin = Math.min(35, Math.round(activeKitchenQueue * 2.5 + readyWaiting * 2));

  // Folga de trânsito inteligente
  const trafficMult = getTrafficMultiplier(now);
  const trafficBufferMin = Math.max(
    4,
    Math.round(avgDeliveryTransitMin * (trafficMult - 1)) + 3
  );

  const rawMin = avgKitchenPrepMin + avgDeliveryTransitMin + queueDelayMin;
  const rawMax = rawMin + trafficBufferMin + 6;

  const estimatedMinutesMin = roundTo5(rawMin);
  const estimatedMinutesMax = Math.max(estimatedMinutesMin + 10, roundTo5(rawMax));

  const loadLevel: 'NORMAL' | 'MODERATE' | 'HIGH' =
    activeKitchenQueue >= 8 || queueDelayMin >= 18
      ? 'HIGH'
      : activeKitchenQueue >= 4 || queueDelayMin >= 8
        ? 'MODERATE'
        : 'NORMAL';

  return {
    estimatedMinutesMin,
    estimatedMinutesMax,
    avgKitchenPrepMin,
    avgDeliveryTransitMin,
    trafficBufferMin,
    activeKitchenQueue,
    loadLevel,
    updatedAt: now.toISOString(),
  };
}
