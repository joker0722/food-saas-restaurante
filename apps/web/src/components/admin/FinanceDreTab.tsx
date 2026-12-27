'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatBRL } from '@food-saas/shared';
import { Check, Copy, Plus, ShoppingCart, Trash2, TrendingUp } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface DreData {
  periodDays: number;
  ordersCount: number;
  grossRevenueCents: number;
  discountsCents: number;
  netRevenueCents: number;
  realCmvCents: number;
  products:{name:string,qty:number,cost:number,net:number,missing:boolean}[];
  grossProfitCents: number;
  variableExpensesCents: number;
  contributionMarginCents: number;
  contributionMarginPct: number;
  fixedExpensesCents: number;
  netProfitCents: number;
  netMarginPct: number;
  breakEvenRevenueCents: number;
  breakEvenOrders: number;
}

interface ExpenseRow {
  id: string;
  category: string;
  description: string;
  type: 'FIXED' | 'VARIABLE';
  amountCents: number;
  dueDate: string;
  isPaid: boolean;
}

interface AbcRow {
  productId: string;
  productName: string;
  quantitySold: number;
  revenueCents: number;
  revenueSharePct: number;
  abcClass: 'A' | 'B' | 'C';
}

interface ShoppingListRes {
  items: Array<{
    ingredientId: string;
    name: string;
    unit: string;
    stockQty: number;
    minStockQty: number;
    suggestedBuyQty: number;
    estimatedCostCents: number;
  }>;
  totalEstimatedCostCents: number;
  whatsappText: string;
}

export function FinanceDreTab() {
  const [dre, setDre] = useState<DreData | null>(null);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [abc, setAbc] = useState<AbcRow[]>([]);
  const [shopping, setShopping] = useState<ShoppingListRes | null>(null);
  const [copiedShop, setCopiedShop] = useState(false);

  const [expCategory, setExpCategory] = useState('Aluguel');
  const [expDesc, setExpDesc] = useState('');
  const [expType, setExpType] = useState<'FIXED' | 'VARIABLE'>('FIXED');
  const [expAmount, setExpAmount] = useState('');

  const load = useCallback(async () => {
    const [dreRes, expRes, abcRes, shopRes] = await Promise.all([
      apiFetch<DreData>('/api/v1/finance/dre', { auth: true }),
      apiFetch<ExpenseRow[]>('/api/v1/finance/expenses', { auth: true }),
      apiFetch<AbcRow[]>('/api/v1/finance/abc', { auth: true }),
      apiFetch<ShoppingListRes>('/api/v1/finance/shopping-list', { auth: true }),
    ]);
    setDre(dreRes);
    setExpenses(expRes);
    setAbc(abcRes);
    setShopping(shopRes);
  }, []);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const cents = Math.round((Number(expAmount.replace(',', '.')) || 0) * 100);
    if (!expDesc.trim() || !cents) return;
    await apiFetch('/api/v1/finance/expenses', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({
        category: expCategory,
        description: expDesc.trim(),
        type: expType,
        amountCents: cents,
        dueDate: new Date().toISOString(),
        isPaid: true,
      }),
    });
    setExpDesc('');
    setExpAmount('');
    await load();
  };

  const toggleExpensePaid = async (id: string, isPaid: boolean) => {
    const prev = expenses;
    setExpenses((list) => list.map((e) => (e.id === id ? { ...e, isPaid: !isPaid } : e)));
    try {
      await apiFetch(`/api/v1/finance/expenses/${id}`, {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ isPaid: !isPaid }),
      });
      void load();
    } catch {
      setExpenses(prev);
    }
  };

  const deleteExpense = async (id: string) => {
    const prev = expenses;
    setExpenses((list) => list.filter((e) => e.id !== id));
    try {
      await apiFetch(`/api/v1/finance/expenses/${id}`, { method: 'DELETE', auth: true });
      void load();
    } catch {
      setExpenses(prev);
    }
  };

  return (
    <div className="finance-panel space-y-4 sm:space-y-6">
      {/* DRE Simplificada + Ponto de Equilíbrio */}
      {dre && (
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3 sm:p-5 lg:col-span-7">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
              <TrendingUp className="h-4 w-4 text-emerald-400" /> DRE Simplificada (Últimos 30 dias)
            </h2>

            <div className="finance-totals space-y-2 text-sm tabular-nums">
              <div className="flex justify-between py-1">
                <span className="text-zinc-300">(+) Receita Bruta ({dre.ordersCount} pedidos)</span>
                <span className="font-bold text-white">{formatBRL(dre.grossRevenueCents)}</span>
              </div>
              <div className="flex justify-between py-1 text-red-300">
                <span>(-) Descontos / Cupons / Cashback</span>
                <span>-{formatBRL(dre.discountsCents)}</span>
              </div>
              <div className="flex justify-between border-t border-zinc-800 py-1.5 font-bold">
                <span>(=) Receita Líquida</span>
                <span className="text-white">{formatBRL(dre.netRevenueCents)}</span>
              </div>
              <div className="flex justify-between py-1 text-red-300">
                <span>(-) CMV Real (Ficha Técnica dos itens vendidos)</span>
                <span>-{formatBRL(dre.realCmvCents)}</span>
              </div>
              <div className="flex justify-between py-1 text-red-300">
                <span>(-) Despesas Variáveis (Embalagens, Marketing, etc.)</span>
                <span>-{formatBRL(dre.variableExpensesCents)}</span>
              </div>
              <div className="flex justify-between border-t border-zinc-800 py-1.5 font-bold">
                <span>(=) Margem de Contribuição ({dre.contributionMarginPct}%)</span>
                <span className="text-amber-300">{formatBRL(dre.contributionMarginCents)}</span>
              </div>
              <div className="flex justify-between py-1 text-red-300">
                <span>(-) Despesas Fixas (Aluguel, Folha, Energia/Gás)</span>
                <span>-{formatBRL(dre.fixedExpensesCents)}</span>
              </div>
              <div className="flex justify-between border-t border-zinc-700 pt-3 text-base font-black">
                <span>(=) Resultado Líquido do Período ({dre.netMarginPct}%)</span>
                <span className={dre.netProfitCents >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                  {formatBRL(dre.netProfitCents)}
                </span>
              </div>
            </div>

            <details className="mt-4 rounded-xl bg-zinc-950 p-3 text-sm">
            <summary className="cursor-pointer font-bold text-orange-300">Resultado por item · 30 dias</summary>
            <p className="my-2 text-xs text-zinc-400">Venda após descontos proporcionais menos o custo da receita atual. Preço sugerido por unidade para custo de 30%, antes de taxas e despesas.</p>
            {dre.products?.map((p,i)=><div key={i} className="border-t border-white/10 py-2">
             <strong>{p.qty} × {p.name}</strong>
             {p.missing?<p>Cadastre a receita para calcular</p>:<p>Margem bruta {formatBRL(p.net-p.cost)} · Preço sugerido {formatBRL(Math.ceil(p.cost/p.qty/0.3))}</p>}
            </div>)}</details>
            <div className="mt-4 rounded-xl border border-orange-500/30 bg-orange-500/5 p-3 text-xs">
              <strong className="text-orange-300">Ponto de Equilíbrio (Break-Even):</strong>{' '}
              {dre.breakEvenRevenueCents > 0 ? (
                <span>
                  Você precisa faturar <strong>{formatBRL(dre.breakEvenRevenueCents)}</strong> (aprox.{' '}
                  <strong>{dre.breakEvenOrders} pedidos</strong> no ticket atual) para cobrir todas as
                  despesas fixas.
                </span>
              ) : (
                <span className="text-zinc-400">
                  Aumente o volume de vendas registradas para projetar o ponto de equilíbrio exato.
                </span>
              )}
            </div>
          </div>

          {/* Contas a Pagar / Despesas Fixas & Variáveis */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3 sm:p-5 lg:col-span-5">
            <h3 className="mb-3 text-sm font-black uppercase tracking-wider text-zinc-300">
              Despesas Fixas & Variáveis
            </h3>

            <form onSubmit={addExpense} className="expense-form mb-4 grid gap-3 rounded-xl bg-zinc-950/70 p-3">
              <label>Categoria
                <input required value={expCategory} onChange={e=>setExpCategory(e.target.value)} placeholder="Categoria" />
              </label>
              <label>Tipo de despesa
                <select value={expType} onChange={e=>setExpType(e.target.value as 'FIXED' | 'VARIABLE')}>
                  <option value="FIXED">Fixa</option>
                  <option value="VARIABLE">Variável</option>
                </select>
              </label>
              <label className="col-span-full">Descrição
                <input required value={expDesc} onChange={e=>setExpDesc(e.target.value)} placeholder="Ex. Gás de cozinha" />
              </label>
              <label>Valor (R$)
                <input required inputMode="decimal" value={expAmount} onChange={e=>setExpAmount(e.target.value)} placeholder="0,00" />
              </label>
              <button className="flex min-h-11 items-center justify-center gap-1 self-end rounded-xl bg-orange-400 px-2 text-sm font-bold text-zinc-950">
                <Plus className="size-4" /> Adicionar
              </button>
            </form>

            <div className="space-y-2 sm:max-h-80 sm:overflow-y-auto">
              {expenses.map((ex) => (
                <div
                  key={ex.id}
                  className="finance-line flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">
                      {ex.description}{' '}
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                        {ex.type === 'FIXED' ? 'FIXA' : 'VAR'}
                      </span>
                    </p>
                    <p className="text-[11px] text-zinc-500">{ex.category}</p>
                  </div>
                  <div className="expense-actions flex flex-wrap items-center gap-1">
                    <span className="mr-auto font-bold text-zinc-200">{formatBRL(ex.amountCents)}</span>
                    <button
                      onClick={() => toggleExpensePaid(ex.id, ex.isPaid)}
                      className={`rounded p-1 ${
                        ex.isPaid ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-800 text-zinc-500'
                      }`}
                      title={ex.isPaid ? 'Pago' : 'Marcar como pago'}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      aria-label="Excluir despesa" onClick={() => deleteExpense(ex.id)}
                      className="p-1 text-zinc-500 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Curva ABC + Lista de Compras Automática */}
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3 sm:p-5">
          <h3 className="mb-3 text-sm font-black uppercase tracking-wider text-zinc-300">
            Curva ABC de Produtos (Pareto 80/15/5)
          </h3>
          {abc.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500">
              Sem vendas suficientes nos últimos 30 dias para montar a Curva ABC.
            </p>
          ) : (
            <div className="space-y-2">
              {abc.map((item) => (
                <div
                  key={item.productId}
                  className="finance-line flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-lg text-xs font-black ${
                        item.abcClass === 'A'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : item.abcClass === 'B'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {item.abcClass}
                    </span>
                    <div>
                      <p className="font-bold text-white">{item.productName}</p>
                      <p className="text-[11px] text-zinc-500">{item.quantitySold} un vendidas</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-emerald-400">{formatBRL(item.revenueCents)}</p>
                    <p className="text-[11px] text-zinc-500">{item.revenueSharePct}% receita</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-zinc-300">
              <ShoppingCart className="h-4 w-4 text-orange-400" /> Lista de Compras Automática
            </h3>
            {shopping && shopping.items.length > 0 && (
              <button
                onClick={() => {
                  navigator.clipboard.writeText(shopping.whatsappText);
                  setCopiedShop(true);
                  setTimeout(() => setCopiedShop(false), 2000);
                }}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
              >
                <Copy className="h-3.5 w-3.5" /> {copiedShop ? 'Copiado!' : 'Copiar p/ Fornecedor'}
              </button>
            )}
          </div>

          {!shopping || shopping.items.length === 0 ? (
            <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-6 text-center text-xs text-emerald-300">
              ✓ Todos os insumos estão acima do estoque mínimo de segurança!
            </p>
          ) : (
            <div className="space-y-2">
              {shopping.items.map((it) => (
                <div
                  key={it.ingredientId}
                  className="finance-line flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/5 px-3 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">{it.name}</p>
                    <p className="text-[11px] text-zinc-400">
                      Atual: {it.stockQty} {it.unit} (mín. {it.minStockQty} {it.unit})
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-black text-amber-300">
                      Comprar {it.suggestedBuyQty} {it.unit}
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      Est. {formatBRL(it.estimatedCostCents)}
                    </p>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap justify-between gap-2 border-t border-zinc-800 pt-2 text-xs font-black">
                <span>Custo Estimado de Reposição</span>
                <span className="text-orange-400">
                  {formatBRL(shopping.totalEstimatedCostCents)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
