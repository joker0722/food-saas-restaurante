'use client';

import { useState } from 'react';
import { formatBRL } from '@food-saas/shared';
import { BarChart3, Clock, Flame, PieChart, TrendingUp } from 'lucide-react';

export interface OperationsChartsData {
  dailyLast7Days: Array<{
    date: string;
    label: string;
    orders: number;
    revenueCents: number;
    avgTicketCents: number;
  }>;
  hourlyToday: Array<{
    hour: number;
    label: string;
    orders: number;
    revenueCents: number;
  }>;
  byChannel: Array<{
    channel: string;
    orders: number;
    revenueCents: number;
  }>;
  byStatus: Array<{
    status: string;
    count: number;
  }>;
  topProducts: Array<{
    name: string;
    quantity: number;
    revenueCents: number;
  }>;
}

interface BottleneckSnapshot {
  avgAcceptedToKitchenMin: number;
  avgKitchenToReadyMin: number;
  avgReadyToDeliveryMin: number;
}

const CHANNEL_META: Record<string, { label: string; color: string; dot: string }> = {
  DELIVERY: { label: 'Delivery', color: '#f97316', dot: 'bg-orange-500' },
  PICKUP: { label: 'Retirada', color: '#38bdf8', dot: 'bg-sky-400' },
  COUNTER: { label: 'Balcão PDV', color: '#10b981', dot: 'bg-emerald-500' },
  TABLE: { label: 'Mesa QR', color: '#a855f7', dot: 'bg-purple-500' },
};

export function OperationsCharts({
  charts,
  bottlenecks,
}: {
  charts: OperationsChartsData | null;
  bottlenecks: BottleneckSnapshot | null;
}) {
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);

  if (!charts) return null;

  const maxDailyRev = Math.max(...charts.dailyLast7Days.map((d) => d.revenueCents), 100);
  const maxHourlyOrders = Math.max(...charts.hourlyToday.map((h) => h.orders), 1);
  const totalChannelOrders = charts.byChannel.reduce((acc, c) => acc + c.orders, 0);
  const maxProductQty = Math.max(...charts.topProducts.map((p) => p.quantity), 1);

  // Calcula arcos SVG para o gráfico Donut de canais
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;
  const donutSegments = charts.byChannel
    .filter((c) => c.orders > 0)
    .map((c) => {
      const pct = totalChannelOrders > 0 ? c.orders / totalChannelOrders : 0;
      const dash = pct * circumference;
      const seg = {
        ...c,
        pct,
        dash,
        offset: offsetAcc,
        color: CHANNEL_META[c.channel]?.color ?? '#71717a',
      };
      offsetAcc += dash;
      return seg;
    });

  // Exibe faixa horária mais relevante (10h até 23h, ou todas com pedidos)
  const visibleHours = charts.hourlyToday.filter((h) => h.hour >= 10 || h.orders > 0);

  return (
    <div className="space-y-5">
      {/* Linha 1: Faturamento 7 Dias + Donut por Canal */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Gráfico de Barras / Tendência 7 Dias */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-black text-white">
                <TrendingUp className="h-4 w-4 text-emerald-400" /> Faturamento — Últimos 7 Dias
              </h3>
              <p className="text-[11px] text-zinc-400">
                Passe o mouse nas colunas para ver pedidos e ticket médio de cada dia
              </p>
            </div>
            {hoveredDay !== null && charts.dailyLast7Days[hoveredDay] && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-right text-[11px]">
                <p className="font-black text-emerald-300">
                  {charts.dailyLast7Days[hoveredDay].label}:{' '}
                  {formatBRL(charts.dailyLast7Days[hoveredDay].revenueCents)}
                </p>
                <p className="text-zinc-300">
                  {charts.dailyLast7Days[hoveredDay].orders} pedidos · Ticket{' '}
                  {formatBRL(charts.dailyLast7Days[hoveredDay].avgTicketCents)}
                </p>
              </div>
            )}
          </div>

          <div className="flex h-48 items-end gap-2.5 pt-4">
            {charts.dailyLast7Days.map((day, idx) => {
              const heightPct = Math.max(
                day.revenueCents > 0 ? Math.round((day.revenueCents / maxDailyRev) * 100) : 4,
                4
              );
              const isHovered = hoveredDay === idx;
              return (
                <div
                  key={day.date}
                  onMouseEnter={() => setHoveredDay(idx)}
                  onMouseLeave={() => setHoveredDay(null)}
                  className="flex flex-1 flex-col items-center gap-2"
                >
                  <span
                    className={`text-[10px] font-bold transition ${
                      isHovered ? 'text-emerald-300' : 'text-zinc-500'
                    }`}
                  >
                    {day.revenueCents > 0 ? formatBRL(day.revenueCents).replace('R$\u00a0', '') : '0'}
                  </span>
                  <div className="flex h-32 w-full items-end rounded-xl bg-zinc-950/70 p-1">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-lg transition-all duration-300 ${
                        day.revenueCents > 0
                          ? isHovered
                            ? 'bg-gradient-to-t from-emerald-600 to-emerald-400 shadow-lg shadow-emerald-500/30'
                            : 'bg-gradient-to-t from-orange-600 to-amber-400'
                          : 'bg-zinc-800/60'
                      }`}
                    />
                  </div>
                  <span className="text-[10px] font-semibold text-zinc-400">{day.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Gráfico Donut: Pedidos por Canal */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-black text-white">
            <PieChart className="h-4 w-4 text-orange-400" /> Pedidos por Canal (7 dias)
          </h3>

          <div className="flex items-center justify-center py-2">
            <div className="relative h-36 w-36">
              <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
                <circle
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke="#27272a"
                  strokeWidth="16"
                />
                {donutSegments.map((seg) => (
                  <circle
                    key={seg.channel}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="16"
                    strokeDasharray={`${seg.dash} ${circumference - seg.dash}`}
                    strokeDashoffset={-seg.offset}
                    strokeLinecap="butt"
                  />
                ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-2xl font-black text-white">{totalChannelOrders}</span>
                <span className="text-[10px] font-semibold text-zinc-400">pedidos</span>
              </div>
            </div>
          </div>

          <div className="mt-3 space-y-2 text-xs">
            {charts.byChannel.map((c) => {
              const meta = CHANNEL_META[c.channel] ?? { label: c.channel, dot: 'bg-zinc-500' };
              const pct =
                totalChannelOrders > 0 ? Math.round((c.orders / totalChannelOrders) * 100) : 0;
              return (
                <div key={c.channel} className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-zinc-300">
                    <span className={`h-2.5 w-2.5 rounded-full ${meta.dot}`} />
                    {meta.label}
                  </span>
                  <span className="font-bold text-white">
                    {c.orders} <span className="text-zinc-500">({pct}%)</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Linha 2: Horários de Pico (Hoje) + Top Produtos + Termômetro de Gargalos */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Picos por Hora */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-black text-white">
              <BarChart3 className="h-4 w-4 text-sky-400" /> Picos por Hora (Hoje)
            </h3>
            {hoveredHour !== null && visibleHours[hoveredHour] && (
              <span className="text-[11px] font-bold text-sky-300">
                {visibleHours[hoveredHour].label}: {visibleHours[hoveredHour].orders} ped.
              </span>
            )}
          </div>
          <div className="flex h-36 items-end gap-1 pt-2">
            {visibleHours.map((slot, idx) => {
              const hPct =
                slot.orders > 0 ? Math.max(Math.round((slot.orders / maxHourlyOrders) * 100), 14) : 6;
              return (
                <div
                  key={slot.hour}
                  onMouseEnter={() => setHoveredHour(idx)}
                  onMouseLeave={() => setHoveredHour(null)}
                  className="flex flex-1 flex-col items-center gap-1"
                  title={`${slot.label}: ${slot.orders} pedidos (${formatBRL(slot.revenueCents)})`}
                >
                  <div className="flex h-28 w-full items-end">
                    <div
                      style={{ height: `${hPct}%` }}
                      className={`w-full rounded-t transition-all ${
                        slot.orders > 0
                          ? 'bg-gradient-to-t from-sky-600 to-cyan-400'
                          : 'bg-zinc-800/60'
                      }`}
                    />
                  </div>
                  <span className="text-[9px] text-zinc-500">
                    {slot.hour % 2 === 0 ? `${slot.hour}h` : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Top Produtos Mais Vendidos */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-black text-white">
            <Flame className="h-4 w-4 text-orange-500" /> Mais Vendidos (7 dias)
          </h3>
          {charts.topProducts.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500">
              Faça pedidos para ver o ranking dos campeões de venda.
            </p>
          ) : (
            <div className="space-y-3">
              {charts.topProducts.map((p, idx) => {
                const widthPct = Math.max(Math.round((p.quantity / maxProductQty) * 100), 10);
                return (
                  <div key={p.name}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="truncate pr-2 font-bold text-zinc-200">
                        {idx + 1}. {p.name}
                      </span>
                      <span className="shrink-0 text-[11px] font-bold text-amber-300">
                        {p.quantity}x · {formatBRL(p.revenueCents)}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-zinc-950">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className="h-full rounded-full bg-gradient-to-r from-orange-600 to-amber-400"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Termômetro Visual de Gargalo SLA da Cozinha */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-black text-white">
            <Clock className="h-4 w-4 text-amber-400" /> Funil de Tempo (SLA Cozinha)
          </h3>
          <div className="space-y-4">
            {[
              {
                label: 'Aceite → Início na Chapa',
                value: bottlenecks?.avgAcceptedToKitchenMin ?? 0,
                target: 4,
              },
              {
                label: 'Chapa → Pedido Pronto',
                value: bottlenecks?.avgKitchenToReadyMin ?? 0,
                target: 12,
              },
              {
                label: 'Pronto → Saiu p/ Entrega',
                value: bottlenecks?.avgReadyToDeliveryMin ?? 0,
                target: 8,
              },
            ].map((stage) => {
              const ratio = Math.min(Math.round((stage.value / Math.max(stage.target * 1.5, 1)) * 100), 100);
              const color =
                stage.value <= stage.target
                  ? 'bg-emerald-500'
                  : stage.value <= stage.target * 1.35
                    ? 'bg-amber-500'
                    : 'bg-red-500';
              return (
                <div key={stage.label}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="text-zinc-300">{stage.label}</span>
                    <span className="font-black text-white">
                      {stage.value} min{' '}
                      <span className="font-normal text-zinc-500">/ meta {stage.target}m</span>
                    </span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-zinc-950">
                    <div
                      style={{ width: `${Math.max(ratio, stage.value > 0 ? 8 : 0)}%` }}
                      className={`h-full rounded-full transition-all ${color}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-4 text-[11px] text-zinc-500">
            Verde: dentro da meta · Amarelo: atenção · Vermelho: gargalo no horário de pico.
          </p>
        </div>
      </div>
    </div>
  );
}
