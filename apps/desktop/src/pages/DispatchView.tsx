import { useCallback, useEffect, useState } from 'react';
import { formatBRL, type OrderDTO } from '@food-saas/shared';
import { CheckCircle2, MapPin, Truck } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface Courier {
  id: string;
  name: string;
  vehicle: string | null;
}

export function DispatchView() {
  const [orders, setOrders] = useState<OrderDTO[]>([]);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [selectedCourier, setSelectedCourier] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const [ordRes, catRes] = await Promise.all([
      apiRequest<OrderDTO[]>('/api/v1/orders?status=READY,OUT_FOR_DELIVERY&limit=80'),
      apiRequest<{ couriers: Courier[] }>('/api/v1/catalog'),
    ]);
    setOrders(ordRes);
    setCouriers(catRes.couriers);
  }, []);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  const dispatch = async (orderId: string) => {
    const courierId = selectedCourier[orderId] ?? couriers[0]?.id;
    await apiRequest(`/api/v1/orders/${orderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'OUT_FOR_DELIVERY', courierId }),
    });
    await load();
  };

  const complete = async (orderId: string) => {
    await apiRequest(`/api/v1/orders/${orderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'COMPLETED' }),
    });
    await load();
  };

  const readyOrders = orders.filter((o) => o.status === 'READY');
  const outOrders = orders.filter((o) => o.status === 'OUT_FOR_DELIVERY');

  return (
    <div className="grid h-full grid-cols-2 gap-6 overflow-y-auto p-6">
      <div>
        <h2 className="mb-4 text-sm font-black uppercase tracking-wider text-emerald-400">
          Prontos para Despacho ({readyOrders.length})
        </h2>
        <div className="space-y-3">
          {readyOrders.map((ord) => (
            <div key={ord.id} className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
              <div className="flex items-center justify-between">
                <span className="text-lg font-black text-white">#{ord.number}</span>
                <span className="font-bold text-emerald-400">{formatBRL(ord.totalCents)}</span>
              </div>
              <p className="mt-1 text-xs text-zinc-300">{ord.customerName ?? 'Cliente Balcão'}</p>
              {ord.deliveryAddress && (
                <p className="mt-1 flex items-center gap-1 text-xs text-zinc-400">
                  <MapPin className="h-3.5 w-3.5 text-orange-400" />
                  {ord.deliveryNeighborhood ? `[${ord.deliveryNeighborhood}] ` : ''}
                  {ord.deliveryAddress}
                </p>
              )}

              {ord.channel === 'DELIVERY' ? (
                <div className="mt-3 flex gap-2">
                  <select
                    value={selectedCourier[ord.id] ?? couriers[0]?.id ?? ''}
                    onChange={(e) =>
                      setSelectedCourier((prev) => ({ ...prev, [ord.id]: e.target.value }))
                    }
                    className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-white"
                  >
                    {couriers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.vehicle ? `(${c.vehicle})` : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => dispatch(ord.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-black text-white hover:bg-sky-500"
                  >
                    <Truck className="h-4 w-4" /> Saiu p/ Entrega
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => complete(ord.id)}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-black text-white"
                >
                  <CheckCircle2 className="h-4 w-4" /> Entregue no Balcão
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div>
        <h2 className="mb-4 text-sm font-black uppercase tracking-wider text-sky-400">
          Em Rota com Motoboy ({outOrders.length})
        </h2>
        <div className="space-y-3">
          {outOrders.map((ord) => (
            <div key={ord.id} className="rounded-2xl border border-sky-500/30 bg-zinc-900 p-4">
              <div className="flex items-center justify-between">
                <span className="text-lg font-black text-white">#{ord.number}</span>
                <span className="rounded bg-sky-500/20 px-2 py-0.5 text-xs font-bold text-sky-300">
                  {ord.courierName ?? 'Motoboy'}
                </span>
              </div>
              <p className="mt-1 text-xs text-zinc-400">{ord.deliveryAddress}</p>
              <button
                onClick={() => complete(ord.id)}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-black text-white hover:bg-emerald-500"
              >
                <CheckCircle2 className="h-4 w-4" /> Confirmar Entrega Concluída
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
