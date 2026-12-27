'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatBRL } from '@food-saas/shared';
import { Gift, MessageCircle, Plus, Tag } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface CouponRow {
  id: string;
  code: string;
  type: 'PERCENT' | 'FIXED' | 'FREE_DELIVERY';
  value: number;
  minOrderCents: number;
  usedCount: number;
  maxUses: number | null;
  firstOrderOnly: boolean;
  isActive: boolean;
}

interface CustomerCrmRow {
  id: string;
  name: string;
  phone: string;
  balanceCents: number;
  totalOrders: number;
  totalSpentCents: number;
  daysInactive: number;
  whatsappReactivationUrl: string;
}

export function MarketingCrmTab() {
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [customers, setCustomers] = useState<CustomerCrmRow[]>([]);

  const [code, setCode] = useState('');
  const [type, setType] = useState<'PERCENT' | 'FIXED' | 'FREE_DELIVERY'>('PERCENT');
  const [value, setValue] = useState('10');
  const [minReais, setMinReais] = useState('25');
  const [firstOrderOnly, setFirstOrderOnly] = useState(false);

  const load = useCallback(async () => {
    const [cRes, custRes] = await Promise.all([
      apiFetch<CouponRow[]>('/api/v1/marketing/coupons', { auth: true }),
      apiFetch<CustomerCrmRow[]>('/api/v1/marketing/customers', { auth: true }),
    ]);
    setCoupons(cRes);
    setCustomers(custRes);
  }, []);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  const createCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    const rawVal = Number(value.replace(',', '.')) || 0;
    const normalizedValue = type === 'FIXED' ? Math.round(rawVal * 100) : Math.round(rawVal);

    await apiFetch('/api/v1/marketing/coupons', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({
        code: code.trim().toUpperCase(),
        type,
        value: normalizedValue,
        minOrderCents: Math.round((Number(minReais.replace(',', '.')) || 0) * 100),
        firstOrderOnly,
      }),
    });
    setCode('');
    await load();
  };

  const toggleCoupon = async (id: string, isActive: boolean) => {
    const prev = coupons;
    setCoupons((list) => list.map((c) => (c.id === id ? { ...c, isActive: !isActive } : c)));
    try {
      await apiFetch(`/api/v1/marketing/coupons/${id}`, {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ isActive: !isActive }),
      });
    } catch {
      setCoupons(prev);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Cupons Promocionais */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 lg:col-span-5">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
          <Tag className="h-4 w-4 text-orange-400" /> Cupons de Desconto
        </h2>

        <form onSubmit={createCoupon} className="mb-4 space-y-2 rounded-xl bg-zinc-950/70 p-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Código (ex: SEXTA15)"
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-bold uppercase text-white"
            />
            <select
              value={type}
              onChange={(e) => setType(e.target.value as typeof type)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
            >
              <option value="PERCENT">% Desconto</option>
              <option value="FIXED">R$ Fixo</option>
              <option value="FREE_DELIVERY">Frete Grátis</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {type !== 'FREE_DELIVERY' && (
              <input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={type === 'PERCENT' ? '% (ex: 15)' : 'R$ (ex: 10)'}
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
              />
            )}
            <input
              value={minReais}
              onChange={(e) => setMinReais(e.target.value)}
              placeholder="Pedido mín. R$"
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={firstOrderOnly}
                onChange={(e) => setFirstOrderOnly(e.target.checked)}
              />
              Só 1ª compra
            </label>
            <button className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-bold text-white">
              <Plus className="h-3.5 w-3.5" /> Criar Cupom
            </button>
          </div>
        </form>

        <div className="space-y-2">
          {coupons.map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2.5 text-xs"
            >
              <div>
                <p className="font-black text-orange-300">{c.code}</p>
                <p className="text-[11px] text-zinc-400">
                  {c.type === 'PERCENT'
                    ? `${c.value}% OFF`
                    : c.type === 'FIXED'
                      ? `${formatBRL(c.value)} OFF`
                      : 'Frete Grátis'}{' '}
                  · Mín. {formatBRL(c.minOrderCents)} · {c.usedCount} usos
                </p>
              </div>
              <button
                onClick={() => toggleCoupon(c.id, c.isActive)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                  c.isActive ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-800 text-zinc-500'
                }`}
              >
                {c.isActive ? 'Ativo' : 'Pausado'}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* CRM Cashback & Reativação WhatsApp */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 lg:col-span-7">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
          <Gift className="h-4 w-4 text-amber-400" /> Fidelidade (Cashback) & Reativação WhatsApp
        </h2>

        {customers.length === 0 ? (
          <p className="py-12 text-center text-xs text-zinc-500">
            Os clientes aparecem aqui automaticamente assim que concluírem o primeiro pedido com
            WhatsApp.
          </p>
        ) : (
          <div className="space-y-2">
            {customers.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 text-xs"
              >
                <div>
                  <p className="font-bold text-white">
                    {c.name} <span className="text-zinc-500">· {c.phone}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    {c.totalOrders} pedidos · Total {formatBRL(c.totalSpentCents)} ·{' '}
                    <span className={c.daysInactive >= 15 ? 'font-bold text-red-400' : ''}>
                      {c.daysInactive === 0 ? 'Comprou hoje' : `${c.daysInactive} dias inativo`}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 font-black text-amber-300">
                    Cashback {formatBRL(c.balanceCents)}
                  </span>
                  <a
                    href={c.whatsappReactivationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-500"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> Reativar
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
