'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, ChefHat, RefreshCw } from 'lucide-react';
import type { OrderDTO } from '@food-saas/shared';
import { API_URL, apiFetch } from '@/lib/api';
import { can, staffHome, type Staff } from '@/lib/access';

export default function Kitchen() {
  const [orders, setOrders] = useState<OrderDTO[]>();
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      const list = await apiFetch<OrderDTO[]>('/api/v1/orders?status=PAID,IN_KITCHEN&limit=100', {
        auth: true,
        skipCache: true,
      });
      setOrders(list.reverse());
      setError('');
    } catch {
      setError('Não foi possível atualizar a fila. Confira sua sessão.');
    }
  }, []);

  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    apiFetch<{ user: Staff }>('/api/v1/auth/me', { auth: true, ttlMs: 30_000 })
      .then(async ({ user }) => {
        if (cancelled) return;
        if (!can(user, 'view_kds')) {
          window.location.replace(staffHome(user));
          return;
        }
        await loadOrders();

        // Atualiza em tempo real via SSE (sem polling pesado de auth/me)
        apiFetch<{ ticket: string }>('/api/v1/auth/sse-ticket', { auth: true, method: 'POST' })
          .then(({ ticket }) => {
            if (cancelled) return;
            es = new EventSource(
              `${API_URL}/api/v1/realtime/stream?ticket=${encodeURIComponent(ticket)}`
            );
            const refresh = () => void loadOrders();
            es.addEventListener('order.paid', refresh);
            es.addEventListener('order.created', refresh);
            es.addEventListener('order.updated', refresh);
            es.addEventListener('order.item_updated', refresh);
            es.addEventListener('order.canceled', refresh);
          })
          .catch(() => {});

        timer = setInterval(() => void loadOrders(), 15_000);
      })
      .catch(() => {
        if (!cancelled) {
          setOrders(undefined);
          setError('Não foi possível carregar a fila. Confira sua sessão.');
        }
      });

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      es?.close();
    };
  }, [loadOrders]);

  async function ready(id: string, station: string) {
    const prev = orders;
    setBusyId(`${id}:${station}`);
    // Atualização otimista instantânea (0ms)
    setOrders((list) =>
      list
        ?.map((o) =>
          o.id !== id
            ? o
            : {
                ...o,
                items: o.items.map((it) =>
                  it.station === station ? { ...it, stationStatus: 'READY' as const } : it
                ),
              }
        )
        .filter((o) => o.items.some((it) => it.stationStatus !== 'READY'))
    );
    try {
      await apiFetch('/api/v1/orders/' + id + '/kds-bump', {
        auth: true,
        method: 'POST',
        body: JSON.stringify({ station }),
      });
      void loadOrders();
    } catch (e) {
      setOrders(prev);
      setError(e instanceof Error ? e.message : 'Falha ao concluir preparo');
    } finally {
      setBusyId(null);
    }
  }

  async function readyWholeOrder(id: string) {
    const prev = orders;
    setBusyId(id);
    // Conclui o pedido inteiro em 1 clique com atualização otimista
    setOrders((list) => list?.filter((o) => o.id !== id));
    try {
      await apiFetch('/api/v1/orders/' + id + '/status', {
        auth: true,
        method: 'PATCH',
        body: JSON.stringify({ status: 'READY' }),
      });
      void loadOrders();
    } catch (e) {
      setOrders(prev);
      setError(e instanceof Error ? e.message : 'Falha ao concluir pedido');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a className="text-sm text-orange-300 hover:underline" href="/hub">
          ← Minhas áreas
        </a>
        <button
          type="button"
          onClick={() => void loadOrders()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-bold text-zinc-300 hover:text-white"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>
      <h1 className="flex items-center gap-3 text-2xl font-black">
        <ChefHat className="text-orange-400" /> Fila da cozinha
      </h1>
      {error && (
        <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </p>
      )}
      {orders?.length === 0 && (
        <p className="text-zinc-400">Tudo pronto. Aguardando novos pedidos.</p>
      )}
      <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
        {orders?.map((o) => {
          const stations = Array.from(new Set(o.items.map((i) => i.station)));
          return (
            <article
              key={o.id}
              className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-bold">
                  #{o.number} · {o.tableCode || (o.channel === 'DELIVERY' ? 'Entrega' : 'Balcão')}
                </h2>
                {stations.length > 1 && (
                  <button
                    type="button"
                    disabled={busyId === o.id}
                    onClick={() => void readyWholeOrder(o.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-black text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    <Check className="h-3.5 w-3.5" /> Tudo pronto
                  </button>
                )}
              </div>
              {o.notes && <p className="text-amber-200">{o.notes}</p>}
              {stations.map((station) => {
                const items = o.items.filter((i) => i.station === station);
                const done = items.every((i) => i.stationStatus === 'READY');
                return (
                  <section key={station} className="space-y-3 border-t border-zinc-800 pt-3">
                    <h3 className="text-xs font-bold tracking-wide text-orange-300">{station}</h3>
                    {items.map((i) => (
                      <div key={i.id}>
                        <strong>
                          {i.quantity} × {i.productName}
                        </strong>
                        <p className="text-sm text-zinc-300">
                          {[...i.modifiers.map((m) => m.name), i.notes].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                    ))}
                    <button
                      disabled={busyId === `${o.id}:${station}` || done}
                      onClick={() => void ready(o.id, station)}
                      className="w-full rounded-xl bg-emerald-700 py-3 text-sm font-bold hover:bg-emerald-600 disabled:opacity-40"
                    >
                      {done ? 'Concluído' : `Concluir ${station.toLowerCase()}`}
                    </button>
                  </section>
                );
              })}
            </article>
          );
        })}
      </div>
    </main>
  );
}
