'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChefHat } from 'lucide-react';
import type { OrderDTO } from '@food-saas/shared';
import { apiFetch } from '@/lib/api';
import { can, staffHome, type Staff } from '@/lib/access';

export default function Kitchen() {
  const [orders,setOrders] = useState<OrderDTO[]>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const {user} = await apiFetch<{user:Staff}>('/api/v1/auth/me',{auth:true});
      if (!can(user,'view_kds')) return window.location.replace(staffHome(user));
      setOrders((await apiFetch<OrderDTO[]>('/api/v1/orders?status=PAID,IN_KITCHEN&limit=100',{auth:true})).reverse());
      setError('');
    } catch { setOrders(undefined); setError('Não foi possível carregar a fila. Confira sua sessão.'); }
  },[]);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 8000);
    return () => clearInterval(timer);
  },[load]);
  async function ready(id:string, station:string) {
    setBusy(true);
    try {
      await apiFetch('/api/v1/orders/'+id+'/kds-bump',{auth:true,method:'POST',body:JSON.stringify({station})});
      await load();
    } catch(e) { setError(e instanceof Error ? e.message : 'Falha ao concluir preparo'); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-5xl space-y-5 p-5">
    <a className="text-sm text-orange-300" href="/hub">← Minhas áreas</a>
    <h1 className="flex items-center gap-3 text-2xl font-black"><ChefHat className="text-orange-400"/> Fila da cozinha</h1>
    {error && <p role="alert">{error}</p>}
    {orders?.length === 0 && <p className="text-zinc-400">Tudo pronto. Aguardando novos pedidos.</p>}
    <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
      {orders?.map(o => <article key={o.id} className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
        <h2 className="text-xl font-bold">#{o.number} · {o.tableCode || (o.channel === 'DELIVERY' ? 'Entrega' : 'Balcão')}</h2>
        {o.notes && <p className="text-amber-200">{o.notes}</p>}
        {Array.from(new Set(o.items.map(i=>i.station))).map(station => {
          const items = o.items.filter(i=>i.station===station);
          return <section key={station} className="space-y-3 border-t border-zinc-800 pt-3">
            <h3 className="text-xs font-bold tracking-wide text-orange-300">{station}</h3>
            {items.map(i=><div key={i.id}><strong>{i.quantity} × {i.productName}</strong>
              <p className="text-sm text-zinc-300">{[...i.modifiers.map(m=>m.name),i.notes].filter(Boolean).join(' · ')}</p></div>)}
            <button disabled={busy || items.every(i=>i.stationStatus==='READY')} onClick={()=>ready(o.id,station)} className="w-full rounded-xl bg-emerald-700 py-3 text-sm font-bold disabled:opacity-40">Concluir {station.toLowerCase()}</button>
          </section>;
        })}
      </article>)}
    </div>
  </main>;
}
