import { useCallback, useEffect, useState } from 'react';
import {
  KDS_STATION_LABELS,
  KDS_STATIONS,
  ORDER_CHANNEL_LABELS,
  type KdsStation,
  type OrderDTO,
} from '@food-saas/shared';
import { Check, Maximize2, RotateCcw, Volume2 } from 'lucide-react';
import { API_URL, apiRequest, playNewOrderChime } from '../lib/api';

function elapsedMinutes(iso: string, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60_000));
}

export function KdsView() {
  const [station, setStation] = useState<KdsStation>('CHAPA');
  const [orders, setOrders] = useState<OrderDTO[]>([]);
  const [nowMs, setNowMs] = useState(Date.now());
  const [lastBumpedOrderId, setLastBumpedOrderId] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    const list = await apiRequest<OrderDTO[]>('/api/v1/orders?status=PAID,IN_KITCHEN&limit=80');
    // Mais antigo primeiro (FIFO)
    list.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    setOrders(list);
  }, []);

  useEffect(() => {
    loadOrders().catch(console.error);
    const tick = setInterval(() => setNowMs(Date.now()), 5_000);

    let sse: EventSource | null = null;
    let cancelled = false;

    // Usa ticket efêmero de uso único (30s) em vez de expor o JWT principal na URL
    apiRequest<{ ticket: string }>('/api/v1/auth/sse-ticket', { method: 'POST' })
      .then(({ ticket }) => {
        if (cancelled) return;
        const baseUrl = localStorage.getItem('desktop_api_url') ?? API_URL;
        sse = new EventSource(
          `${baseUrl}/api/v1/realtime/stream?ticket=${encodeURIComponent(ticket)}`
        );

        const onIncoming = () => {
          playNewOrderChime();
          loadOrders().catch(console.error);
        };
        const onRefresh = () => loadOrders().catch(console.error);

        sse.addEventListener('order.paid', onIncoming);
        sse.addEventListener('order.created', onIncoming);
        sse.addEventListener('order.updated', onRefresh);
        sse.addEventListener('order.item_updated', onRefresh);
        sse.addEventListener('order.canceled', onRefresh);
      })
      .catch(console.error);

    return () => {
      cancelled = true;
      clearInterval(tick);
      sse?.close();
    };
  }, [loadOrders]);

  const toggleItemReady = async (order: OrderDTO, itemId: string, currentStatus: string) => {
    const next = currentStatus === 'READY' ? ('PREPARING' as const) : ('READY' as const);
    const prev = orders;
    // Atualização otimista instantânea (0ms)
    setOrders((list) =>
      list.map((o) =>
        o.id !== order.id
          ? o
          : {
              ...o,
              items: o.items.map((it) =>
                it.id === itemId ? { ...it, stationStatus: next } : it
              ),
            }
      )
    );
    try {
      await apiRequest(`/api/v1/orders/${order.id}/items/${itemId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ stationStatus: next }),
      });
      void loadOrders();
    } catch {
      setOrders(prev);
    }
  };

  const bumpOrder = async (orderId: string) => {
    const prev = orders;
    // Atualização otimista instantânea (0ms)
    setOrders((list) =>
      station === 'MONTAGEM'
        ? list.filter((o) => o.id !== orderId)
        : list.map((o) =>
            o.id !== orderId
              ? o
              : {
                  ...o,
                  items: o.items.map((it) =>
                    it.station === station ? { ...it, stationStatus: 'READY' as const } : it
                  ),
                }
          )
    );
    setLastBumpedOrderId(orderId);
    try {
      await apiRequest(`/api/v1/orders/${orderId}/kds-bump`, {
        method: 'POST',
        body: JSON.stringify({ station }),
      });
      void loadOrders();
    } catch {
      setOrders(prev);
    }
  };

  const undoLastBump = async () => {
    if (!lastBumpedOrderId) return;
    await apiRequest(`/api/v1/orders/${lastBumpedOrderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'IN_KITCHEN' }),
    });
    setLastBumpedOrderId(null);
    await loadOrders();
  };

  const visibleOrders = orders.filter((ord) => {
    if (station === 'MONTAGEM') return true;
    return ord.items.some((i) => i.station === station && i.stationStatus !== 'READY');
  });

  return (
    <div className="flex h-full flex-col bg-zinc-950">
      {/* Barra de Estações */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/80 px-4 py-3">
        <div className="flex flex-wrap gap-2">
          {KDS_STATIONS.map((st) => (
            <button
              key={st}
              onClick={() => setStation(st)}
              className={`rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider transition ${
                station === st
                  ? 'bg-orange-600 text-white'
                  : 'bg-zinc-800 text-zinc-400 hover:text-white'
              }`}
            >
              {KDS_STATION_LABELS[st]}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => playNewOrderChime()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-bold text-zinc-300 hover:text-white"
            title="Testar alerta sonoro"
          >
            <Volume2 className="h-4 w-4" /> Som
          </button>
          {lastBumpedOrderId && (
            <button
              onClick={undoLastBump}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-black text-white hover:bg-amber-500"
            >
              <RotateCcw className="h-4 w-4" /> Desfazer último pronto
            </button>
          )}
          {window.desktopAPI && (
            <button
              onClick={() => window.desktopAPI?.toggleFullscreen()}
              className="rounded-xl border border-zinc-700 p-2 text-zinc-300 hover:text-white"
              title="Tela cheia"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Cards KDS */}
      <div className="flex-1 overflow-x-auto p-4">
        {visibleOrders.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-zinc-500">
            <p className="text-lg font-black">Fila limpa na estação {station}!</p>
            <p className="mt-1 text-xs">
              Novos pedidos pagos entrarão aqui automaticamente com alerta sonoro.
            </p>
          </div>
        ) : (
          <div className="grid auto-rows-max grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleOrders.map((ord) => {
              const mins = elapsedMinutes(ord.paidAt ?? ord.createdAt, nowMs);
              const isLate = mins >= 18;
              const isWarn = mins >= 12 && mins < 18;

              const headerColor = isLate
                ? 'bg-red-600 text-white'
                : isWarn
                  ? 'bg-amber-500 text-zinc-950'
                  : 'bg-emerald-600 text-white';

              const stationItems =
                station === 'MONTAGEM'
                  ? ord.items
                  : ord.items.filter((i) => i.station === station);

              return (
                <div
                  key={ord.id}
                  className={`flex flex-col overflow-hidden rounded-2xl border-2 bg-zinc-900 ${
                    isLate ? 'kds-late-card border-red-500' : 'border-zinc-800'
                  }`}
                >
                  <div className={`flex items-center justify-between px-4 py-3 ${headerColor}`}>
                    <div>
                      <span className="text-2xl font-black">#{ord.number}</span>
                      <span className="ml-2 rounded bg-black/25 px-2 py-0.5 text-xs font-extrabold">
                        {ord.tableCode ?? ORDER_CHANNEL_LABELS[ord.channel]}
                      </span>
                    </div>
                    <span className="text-xl font-black">{mins} min</span>
                  </div>

                  {ord.customerName && (
                    <div className="border-b border-zinc-800 bg-zinc-950/60 px-4 py-1.5 text-xs font-bold text-zinc-300">
                      Cliente: {ord.customerName}
                    </div>
                  )}

                  <div className="flex-1 divide-y divide-zinc-800 p-4">
                    {stationItems.map((it) => {
                      const done = it.stationStatus === 'READY';
                      return (
                        <button
                          key={it.id}
                          onClick={() => toggleItemReady(ord, it.id, it.stationStatus)}
                          className={`block w-full py-2.5 text-left transition ${
                            done ? 'opacity-40 line-through' : ''
                          }`}
                        >
                          <div className="flex items-baseline gap-2">
                            <span className="rounded bg-orange-600 px-2 py-0.5 text-base font-black text-white">
                              {it.quantity}x
                            </span>
                            <span className="text-lg font-black text-white">{it.productName}</span>
                          </div>

                          <div className="mt-1.5 space-y-1 pl-1">
                            {it.modifiers.map((m) => (
                              <div key={m.id}>
                                {m.type === 'REQUIRED_SINGLE' && (
                                  <span className="inline-block rounded bg-amber-400 px-2 py-0.5 text-xs font-black uppercase text-zinc-950">
                                    {m.name}
                                  </span>
                                )}
                                {m.type === 'REMOVAL' && (
                                  <span className="inline-block rounded bg-red-600 px-2 py-0.5 text-xs font-black uppercase text-white">
                                    {m.name}
                                  </span>
                                )}
                                {m.type === 'EXTRA' && (
                                  <span className="block text-sm font-extrabold text-emerald-300">
                                    + {m.name}
                                  </span>
                                )}
                              </div>
                            ))}
                            {it.notes && (
                              <p className="rounded bg-zinc-800 px-2 py-1 text-xs font-bold text-amber-200">
                                OBS: {it.notes}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    onClick={() => bumpOrder(ord.id)}
                    className="flex w-full items-center justify-center gap-2 bg-emerald-600 py-4 text-base font-black uppercase tracking-wider text-white transition hover:bg-emerald-500 active:bg-emerald-700"
                  >
                    <Check className="h-5 w-5" /> PRONTO ({station})
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
