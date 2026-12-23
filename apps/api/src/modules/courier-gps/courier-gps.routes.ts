import { courierFor } from './identity.js';
import { requirePermission, checkCustomer, tenantPermissions } from '../../common/middleware/permissions.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { realtimeBus } from '../../common/realtime/event-bus.js';
import { Errors } from '../../common/errors/app-error.js';
import { computeRouteEtaWithTraffic, haversineKm } from '../orders/eta.service.js';

const updateLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  orderId: z.string().max(64).optional(),
});

const startDeliverySchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

function buildNavigationLinks(params: {
  address?: string | null;
  neighborhood?: string | null;
  lat?: number | null;
  lng?: number | null;
}) {
  if (typeof params.lat === 'number' && typeof params.lng === 'number') {
    return {
      googleMapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${params.lat},${params.lng}&travelmode=driving`,
      wazeUrl: `https://waze.com/ul?ll=${params.lat},${params.lng}&navigate=yes`,
    };
  }
  const fullAddr = [params.address, params.neighborhood].filter(Boolean).join(', ');
  const q = encodeURIComponent(fullAddr || 'Brasil');
  return {
    googleMapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=driving`,
    wazeUrl: `https://waze.com/ul?q=${q}&navigate=yes`,
  };
}

/**
 * Busca a polilinha de ruas reais (OSRM público) com timeout curto e fallback suave.
 * Chamado no servidor para não afrouxar a CSP do navegador.
 */
async function fetchStreetRoutePoints(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): Promise<Array<[number, number]>> {
  const fallbackLine: Array<[number, number]> = [
    [fromLat, fromLng],
    [(fromLat + toLat) / 2, (fromLng + toLng) / 2],
    [toLat, toLng],
  ];

  // Evita chamadas externas absurdas para distâncias > 80km
  if (haversineKm(fromLat, fromLng, toLat, toLng) > 80) {
    return fallbackLine;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=simplified&geometries=geojson`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return fallbackLine;

    const json = (await res.json()) as {
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
    };
    const coords = json.routes?.[0]?.geometry?.coordinates;
    if (!coords || coords.length < 2) return fallbackLine;
    // OSRM retorna [lng, lat] -> converte para [lat, lng]
    return coords.map(([lng, lat]) => [lat, lng]);
  } catch {
    return fallbackLine;
  }
}

export async function courierGpsRoutes(app: FastifyInstance) {
  /**
   * Lista entregas disponíveis (READY) e em rota (OUT_FOR_DELIVERY) com GPS, ETA e links Maps/Waze.
   */
  app.get(
    '/api/v1/courier/my-deliveries',
    { preHandler: [requireAuth, requirePermission('access_courier_app')] },
    async (request) => {
      const tenantId = request.auth!.tenantId;

      const courier = await courierFor(request.auth!);
      const orders = await prisma.order.findMany({
        where: {
          tenantId,
          channel: 'DELIVERY',
          OR: [{ status: 'READY', courierId: null }, { status: { in: ['READY', 'OUT_FOR_DELIVERY'] }, courierId: courier.id }],
        },
        include: {
          courier: { select: { id: true, name: true, currentLat: true, currentLng: true } },
          items: { select: { productName: true, quantity: true } },
          payments: { select: { method: true, status: true, amountCents: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 40,
      });

      return orders.map((o) => ({
        id: o.id,
        number: o.number,
        status: o.status,
        customerName: o.customerName ?? 'Cliente',
        customerPhone: o.customerPhone,
        deliveryAddress: o.deliveryAddress,
        deliveryNeighborhood: o.deliveryNeighborhood,
        customerLat: o.customerLat,
        customerLng: o.customerLng,
        courierLat: o.courierLat ?? o.courier?.currentLat ?? null,
        courierLng: o.courierLng ?? o.courier?.currentLng ?? null,
        courierLocationUpdatedAt: o.courierLocationUpdatedAt?.toISOString() ?? null,
        estimatedDeliveryMinutes: o.estimatedDeliveryMinutes,
        trafficBufferMinutes: o.trafficBufferMinutes,
        estimatedArrivalAt: o.estimatedArrivalAt?.toISOString() ?? null,
        dispatchedAt: o.dispatchedAt?.toISOString() ?? null,
        courierName: o.courier?.name ?? null,
        totalCents: o.totalCents,
        changeForCents: o.changeForCents,
        notes: o.notes,
        items: o.items,
        payments: o.payments,
        ...buildNavigationLinks({
          address: o.deliveryAddress,
          neighborhood: o.deliveryNeighborhood,
          lat: o.customerLat,
          lng: o.customerLng,
        }),
      }));
    }
  );

  /**
   * Motoboy assume um pedido READY -> OUT_FOR_DELIVERY:
   * EXIGE a localização GPS inicial do motoboy, calcula a estimativa média com folga de trânsito
   * e já envia posição + previsão de chegada ao vivo para o mapa do cliente!
   */
  app.post(
    '/api/v1/courier/orders/:orderId/start',
    { preHandler: [requireAuth, requirePermission('access_courier_app')] },
    async (request) => {
      const { orderId } = request.params as { orderId: string };
      const body = startDeliverySchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const order = await prisma.order.findFirst({
        where: { id: orderId, tenantId },
        include: { tenant: { select: { estimatedMinutesMax: true } } },
      });
      if (!order) throw Errors.notFound('Entrega não encontrada');
      if (order.status !== 'READY' && order.status !== 'OUT_FOR_DELIVERY') {
        throw Errors.conflict('Este pedido ainda não está pronto para entrega');
      }

      const courier = await courierFor(request.auth!);
      if (order.channel !== 'DELIVERY' || (order.courierId && order.courierId !== courier.id)) {
        throw Errors.forbidden('Entrega indisponível');
      }
      const shareGps = (await tenantPermissions(tenantId)).CUSTOMER.customer_track_gps;
      const now = new Date();
      if (courier) {
        await prisma.courier.update({
          where: { id: courier.id },
          data: { currentLat: body.lat, currentLng: body.lng, lastLocationAt: now },
        });
      }

      // Calcula estimativa de percurso + folga inteligente de trânsito
      const eta = computeRouteEtaWithTraffic({
        courierLat: body.lat,
        courierLng: body.lng,
        customerLat: order.customerLat,
        customerLng: order.customerLng,
        fallbackTransitMin: Math.max(15, Math.round(order.tenant.estimatedMinutesMax * 0.6)),
        now,
      });

      const updated = await prisma.order.update({
        where: { id: order.id, tenantId, courierId: order.courierId, status: order.status },
        data: {
          status: 'OUT_FOR_DELIVERY',
          dispatchedAt: order.dispatchedAt ?? now,
          courierLat: body.lat,
          courierLng: body.lng,
          courierLocationUpdatedAt: now,
          estimatedDeliveryMinutes: eta.estimatedDeliveryMinutes,
          trafficBufferMinutes: eta.trafficBufferMin,
          estimatedArrivalAt: eta.estimatedArrivalAt,
          ...(courier ? { courierId: courier.id } : {}),
        },
      });

      realtimeBus.publish({
        type: 'order.updated',
        tenantId,
        orderId: updated.id,
        trackingToken: updated.trackingToken,
        data: {
          orderId: updated.id,
          status: 'OUT_FOR_DELIVERY',
          courierName: courier?.name,
          estimatedDeliveryMinutes: eta.estimatedDeliveryMinutes,
          trafficBufferMinutes: eta.trafficBufferMin,
          estimatedArrivalAt: eta.estimatedArrivalAt.toISOString(),
        },
      });

      if (shareGps) realtimeBus.publish({
        type: 'courier.location',
        tenantId,
        orderId: updated.id,
        trackingToken: updated.trackingToken,
        data: {
          orderId: updated.id,
          orderNumber: updated.number,
          lat: body.lat,
          lng: body.lng,
          distanceKm: eta.distanceKm,
          estimatedDeliveryMinutes: eta.estimatedDeliveryMinutes,
          trafficBufferMinutes: eta.trafficBufferMin,
          estimatedArrivalAt: eta.estimatedArrivalAt.toISOString(),
          updatedAt: now.toISOString(),
        },
      });

      return {
        started: true,
        orderId: updated.id,
        status: updated.status,
        estimatedDeliveryMinutes: eta.estimatedDeliveryMinutes,
        trafficBufferMinutes: eta.trafficBufferMin,
        estimatedArrivalAt: eta.estimatedArrivalAt.toISOString(),
        distanceKm: eta.distanceKm,
      };
    }
  );

  /**
   * Motoboy envia atualização de GPS durante todo o percurso -> recalcula ETA restante com folga de trânsito
   * e transmite ao vivo (SSE) para o mapa do cliente (/pedido/:trackingToken)!
   */
  app.post(
    '/api/v1/courier/location',
    {
      preHandler: [requireAuth, requirePermission('access_courier_app')],
      config: {
        rateLimit: { max: 60, timeWindow: '1 minute' },
      },
    },
    async (request) => {
      const body = updateLocationSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;
      const now = new Date();

      const courier = await courierFor(request.auth!);
      const shareGps = (await tenantPermissions(tenantId)).CUSTOMER.customer_track_gps;

      const activeOrders = await prisma.order.findMany({
        where: {
          tenantId,
          status: 'OUT_FOR_DELIVERY',
          ...(body.orderId ? { id: body.orderId } : {}),
          courierId: courier.id,
        },
        select: {
          id: true,
          trackingToken: true,
          number: true,
          customerLat: true,
          customerLng: true,
          estimatedDeliveryMinutes: true,
          trafficBufferMinutes: true,
          estimatedArrivalAt: true,
        },
      });

      if(activeOrders.length)await prisma.courier.update({where:{id:courier.id},data:{currentLat:body.lat,currentLng:body.lng,lastLocationAt:now}});
            for (const ord of activeOrders) {
        const hasDest = typeof ord.customerLat === 'number' && typeof ord.customerLng === 'number';
        const eta = hasDest
          ? computeRouteEtaWithTraffic({
              courierLat: body.lat,
              courierLng: body.lng,
              customerLat: ord.customerLat,
              customerLng: ord.customerLng,
              now,
            })
          : null;

        await prisma.order.update({
          where: { id: ord.id },
          data: {
            courierLat: body.lat,
            courierLng: body.lng,
            courierLocationUpdatedAt: now,
            ...(eta
              ? {
                  estimatedDeliveryMinutes: eta.estimatedDeliveryMinutes,
                  trafficBufferMinutes: eta.trafficBufferMin,
                  estimatedArrivalAt: eta.estimatedArrivalAt,
                }
              : {}),
          },
        });

        if (shareGps) realtimeBus.publish({
          type: 'courier.location',
          tenantId,
          orderId: ord.id,
          trackingToken: ord.trackingToken,
          data: {
            orderId: ord.id,
            orderNumber: ord.number,
            lat: body.lat,
            lng: body.lng,
            distanceKm: eta?.distanceKm ?? null,
            estimatedDeliveryMinutes: eta?.estimatedDeliveryMinutes ?? ord.estimatedDeliveryMinutes,
            trafficBufferMinutes: eta?.trafficBufferMin ?? ord.trafficBufferMinutes,
            estimatedArrivalAt:
              eta?.estimatedArrivalAt.toISOString() ?? ord.estimatedArrivalAt?.toISOString() ?? null,
            updatedAt: now.toISOString(),
          },
        });
      }

      return {
        updatedOrders: activeOrders.length,
        lat: body.lat,
        lng: body.lng,
        updatedAt: now.toISOString(),
      };
    }
  );

  /**
   * Rota ao vivo (polilinha de ruas Motoboy -> Cliente) para o mapa da tela de rastreio público.
   */
  app.get('/api/v1/public/orders/track/:trackingToken/route', async (request) => {
    const { trackingToken } = request.params as { trackingToken: string };
    const order = await prisma.order.findUnique({
      where: { trackingToken },
      select: {
        tenantId: true,status:true,
        courierLat: true,
        courierLng: true,
        customerLat: true,
        customerLng: true,
        estimatedDeliveryMinutes: true,
        trafficBufferMinutes: true,
        estimatedArrivalAt: true,
      },
    });
    if (!order) throw Errors.notFound('Pedido não encontrado');

    await checkCustomer(order.tenantId, 'customer_track_gps');
    const hasCourier = order.status==='OUT_FOR_DELIVERY' && typeof order.courierLat === 'number' && typeof order.courierLng === 'number';
    const hasCustomer = order.status==='OUT_FOR_DELIVERY' &&
      typeof order.customerLat === 'number' && typeof order.customerLng === 'number';

    let points: Array<[number, number]> = [];
    let distanceKm: number | null = null;

    if (hasCourier && hasCustomer) {
      points = await fetchStreetRoutePoints(
        order.courierLat!,
        order.courierLng!,
        order.customerLat!,
        order.customerLng!
      );
      distanceKm =
        Math.round(
          haversineKm(order.courierLat!, order.courierLng!, order.customerLat!, order.customerLng!) *
            1.32 *
            10
        ) / 10;
    }

    return {
      courier: hasCourier ? { lat: order.courierLat!, lng: order.courierLng! } : null,
      customer: hasCustomer ? { lat: order.customerLat!, lng: order.customerLng! } : null,
      points,
      distanceKm,
      estimatedDeliveryMinutes: order.estimatedDeliveryMinutes,
      trafficBufferMinutes: order.trafficBufferMinutes,
      estimatedArrivalAt: order.estimatedArrivalAt?.toISOString() ?? null,
    };
  });
}
