'use client';
import { FoodArt } from '@/components/FoodArt';
import {Wallet} from '@/components/Wallet';


import { use, useCallback, useEffect, useState } from 'react';
import { formatBRL, ORDER_STATUS_LABELS, type OrderStatus } from '@food-saas/shared';
import {
  BellRing,
  CheckCircle2,
  Flame,
  Minus,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  ShoppingBag,
  Utensils,
} from 'lucide-react';
import { apiFetch,API_URL } from '@/lib/api';

interface TableMenuPayload {
  tenant: {
    name: string;
    slug: string;
    isOpen: boolean;
    estimatedMinutesMin: number;
    estimatedMinutesMax: number;
  };
  table: {
    code: string;
    seats: number;
    billRequestedAt: string | null;
  };
  bill: {
    payable:{id:string,number:number,total:number}[];
    pendingPix?:{pixCopyPaste:string,amountCents:number};
    openOrdersCount: number;
    openTotalCents: number;
    paidCents: number;
    balanceDueCents: number;
    receiptText: string | null;
    items: Array<{
      id: string;
      orderNumber: number;
      orderStatus: OrderStatus;
      productName: string;
      quantity: number;
      unitPriceCents: number;
      notes: string | null;
      modifiers: Array<{ name: string; priceCents: number; type: string }>;
    }>;
  };
  categories: Array<{
    id: string;
    name: string;
    products: Array<{
      id: string;
      name: string;
      description: string | null;
      priceCents: number;
      isHighlight: boolean;
      modifierGroups?: Array<{
        id: string;
        name: string;
        minSelect: number;
        options: Array<{ id: string; name: string; priceCents: number; isDefault: boolean }>;
      }>;
    }>;
  }>;
}

export default function PublicTableQrPage({
  params,
}: {
  params: Promise<{ qrToken: string }>;
}) {
  const { qrToken } = use(params);
  const [data, setData] = useState<TableMenuPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'MENU' | 'BILL'>('MENU');
  const [cart, setCart] = useState<
    Record<
      string,
      { id: string; name: string; priceCents: number; qty: number; modifierOptionIds: string[] }
    >
  >({});
  const [pin,setPin]=useState('');
  const [redeem,setRedeem]=useState(false);
  const [customerName, setCustomerName] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [sendingOrder, setSendingOrder] = useState(false);
  const [callingWaiter, setCallingWaiter] = useState(false);
  const [splitPeople, setSplitPeople] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);

  const loadTable = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/v1/public/table/${encodeURIComponent(qrToken)}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Mesa não encontrada' }));
        throw new Error(err.message);
      }
      const json = (await res.json()) as TableMenuPayload;
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao abrir mesa');
    }
  }, [qrToken]);

  useEffect(() => {
    loadTable();
    const timer = setInterval(loadTable, 7000);
    return () => clearInterval(timer);
  }, [loadTable]);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 5000);
  };

  const updateCart = (
    prod: TableMenuPayload['categories'][number]['products'][number],
    delta: number
  ) => {
    setCart((prev) => {
      const next = { ...prev };
      const cur = next[prod.id];
      const nextQty = (cur?.qty ?? 0) + delta;
      if (nextQty <= 0) {
        delete next[prod.id];
      } else {
        const defaultMods =
          cur?.modifierOptionIds ??
          (prod.modifierGroups ?? [])
            .filter((g) => g.minSelect > 0)
            .flatMap((g) => {
              const def = g.options.find((o) => o.isDefault) ?? g.options[0];
              return def ? [def.id] : [];
            });
        next[prod.id] = {
          id: prod.id,
          name: prod.name,
          priceCents: prod.priceCents,
          qty: nextQty,
          modifierOptionIds: defaultMods,
        };
      }
      return next;
    });
  };

  const cartItems = Object.values(cart);
  const cartTotalCents = cartItems.reduce((s, it) => s + it.priceCents * it.qty, 0);

  const sendTableOrder = async () => {
    if (cartItems.length === 0) return;
    setSendingOrder(true);
    try {
      const res = await fetch(`${API_URL}/api/v1/public/table/${encodeURIComponent(qrToken)}/orders`, {
        method: 'POST', credentials:'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin,redeemCashback:redeem,customerName: customerName.trim() || undefined,
          notes: orderNotes.trim() || undefined,
          items: cartItems.map((it) => ({
            productId: it.id,
            quantity: it.qty,
            modifierOptionIds: it.modifierOptionIds,
          })),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Erro ao enviar pedido' }));
        throw new Error(err.message);
      }
      setRedeem(false); setCart({});
      setOrderNotes('');
      await loadTable();
      setView('BILL');
      flash('Pedido enviado para a cozinha! Ele já aparece na sua notinha abaixo.');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao enviar pedido');
    } finally {
      setSendingOrder(false);
    }
  };

  const handleRequestBill = async () => {
    setCallingWaiter(true);
    try {
      const res = await fetch(
        `${API_URL}/api/v1/public/table/${encodeURIComponent(qrToken)}/request-bill`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Erro ao chamar garçom' }));
        throw new Error(err.message);
      }
      await loadTable();
      flash('Garçom chamado! Aguarde na mesa para fechar sua conta.');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao chamar o garçom');
    } finally {
      setCallingWaiter(false);
    }
  };

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-6 text-center">
        <div className="max-w-sm rounded-2xl border border-red-500/30 bg-zinc-900 p-6">
          <QrCode className="mx-auto mb-3 h-10 w-10 text-red-400" />
          <h1 className="text-lg font-black text-white">QR Code de Mesa Inválido</h1>
          <p className="mt-2 text-xs text-zinc-400">{error}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        Abrindo sua mesa...
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-zinc-950 pb-40 text-zinc-100">
      {/* Cabeçalho da Mesa (Zero Login!) */}
      <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-600 text-white">
              <Flame className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-sm font-black text-white">{data.tenant.name}</h1>
                <span className="shrink-0 rounded-full bg-orange-500/20 px-2 py-0.5 text-[10px] font-black text-orange-300">
                  {data.table.code}
                </span>
              </div>
              <p className="truncate text-[11px] text-zinc-400">Pedido na mesa · Sem login</p>
            </div>
          </div>

          <button
            onClick={() => setView('BILL')}
            className="shrink-0 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-right"
          >
            <span className="block text-[9px] font-bold uppercase text-emerald-300">Sua Conta</span>
            <span className="text-xs font-black text-emerald-400 sm:text-sm">
              {formatBRL(data.bill.balanceDueCents)}
            </span>
          </button>
        </div>

        <div className="mx-auto grid max-w-2xl grid-cols-2 gap-2 px-4 pb-3">
          <button
            onClick={() => setView('MENU')}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-extrabold ${
              view === 'MENU'
                ? 'bg-orange-600 text-white'
                : 'bg-zinc-900 text-zinc-400 hover:text-white'
            }`}
          >
            <Utensils className="h-4 w-4 shrink-0" /> Cardápio
          </button>
          <button
            onClick={() => setView('BILL')}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-extrabold ${
              view === 'BILL'
                ? 'bg-emerald-600 text-white'
                : 'bg-zinc-900 text-zinc-400 hover:text-white'
            }`}
          >
            <Receipt className="h-4 w-4 shrink-0" /> Conta & Garçom
          </button>
        </div>
      </header>
      <Wallet slug={data.tenant.slug} table refresh={cart} setPin={setPin} redeem={redeem} setRedeem={setRedeem}/>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-5">
        {notice && (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/15 p-3.5 text-xs font-bold text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{notice}</span>
          </div>
        )}

        {/* ABA 1: CARDÁPIO DA MESA */}
        {view === 'MENU' && (
          <div className="space-y-6">
            {data.categories.map((cat) => (
              <section key={cat.id} className="space-y-2.5">
                <h2 className="text-sm font-black uppercase tracking-wider text-orange-400">
                  {cat.name}
                </h2>
                <div className="space-y-2">
                  {cat.products.map((p) => {
                    const qty = cart[p.id]?.qty ?? 0;
                    return (
                      <div
                        key={p.id}
                        className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3.5 sm:p-4"
                      >
                        <FoodArt product={p} className="size-[clamp(52px,16vw,86px)] shrink-0 rounded-xl"/>
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-bold text-white">{p.name}</h3>
                          {p.description && (
                            <p className="mt-0.5 line-clamp-2 text-xs text-zinc-400">
                              {p.description}
                            </p>
                          )}
                          <p className="mt-1.5 text-sm font-black text-emerald-400">
                            {formatBRL(p.priceCents)}
                          </p>
                        </div>

                        {qty === 0 ? (
                          <button
                            onClick={() => updateCart(p, 1)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-orange-600 px-3 py-2 text-xs font-black text-white hover:bg-orange-500"
                          >
                            <Plus className="h-4 w-4" /> Pedir
                          </button>
                        ) : (
                          <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-orange-500/40 bg-zinc-950 p-1">
                            <button
                              onClick={() => updateCart(p, -1)}
                              className="rounded-lg bg-zinc-800 p-1.5 text-white"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="w-5 text-center text-xs font-black text-white">
                              {qty}
                            </span>
                            <button
                              onClick={() => updateCart(p, 1)}
                              className="rounded-lg bg-orange-600 p-1.5 text-white"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        {/* ABA 2: CONTA DA MESA, NOTINHA E CHAMAR GARÇOM (SEM PIX DIRETO NA MESA) */}
        {view === 'BILL' && (
          <div className="space-y-5">
            <div className="rounded-3xl border border-emerald-500/30 bg-zinc-900/80 p-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase text-zinc-400">
                    Total na Conta — {data.table.code}
                  </span>
                  <p className="mt-1 text-3xl font-black text-emerald-400">
                    {formatBRL(data.bill.balanceDueCents)}
                  </p>
                </div>
                <button
                  onClick={loadTable}
                  className="shrink-0 rounded-xl border border-zinc-700 p-2.5 text-zinc-300 hover:text-white"
                  title="Atualizar conta"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>

              {data.bill.pendingPix?<div className="rounded-2xl bg-emerald-400/10 p-4">
              <strong>Pix de {formatBRL(data.bill.pendingPix.amountCents)}</strong>
              <textarea className="mt-2 w-full rounded-xl bg-zinc-950 p-2" readOnly value={data.bill.pendingPix.pixCopyPaste}/>
              <button className="min-h-11 font-bold text-emerald-300" onClick={()=>navigator.clipboard.writeText(data.bill.pendingPix!.pixCopyPaste).then(()=>flash('Código copiado')).catch(()=>flash('Copie o código manualmente'))}>Copiar Pix</button></div>:
              data.bill.payable?.map(p=><button className="my-2 min-h-12 w-full rounded-2xl bg-emerald-400 font-bold text-black" key={p.id} onClick={async()=>{
                try{await apiFetch('/api/v1/public/table/'+qrToken+'/pay-pix',{method:'POST',body:JSON.stringify({id:p.id})});await loadTable()}catch(e){flash((e as Error).message)}
              }}>Pagar meu pedido #{p.number} · {formatBRL(p.total)} via Pix</button>)}
              {data.table.billRequestedAt && (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2.5 text-xs font-bold text-amber-200">
                  <BellRing className="h-4 w-4 shrink-0 text-amber-400" />
                  Garçom já foi chamado! Aguarde na mesa para efetuar o pagamento.
                </div>
              )}
            </div>

            {data.bill.items.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 p-8 text-center">
                <p className="text-sm font-bold text-white">Nenhum item em aberto nesta mesa</p>
                <p className="mt-1 text-xs text-zinc-400">
                  Faça um pedido no cardápio ou peça ao garçom — os itens aparecerão na notinha aqui.
                </p>
              </div>
            ) : (
              <>
                {/* Notinha da Conta */}
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                  <h3 className="mb-3 flex items-center gap-2 text-xs font-black uppercase text-amber-300">
                    <Receipt className="h-4 w-4 shrink-0" /> Notinha da Conta (Conferência)
                  </h3>

                  <pre className="overflow-x-auto rounded-xl bg-amber-50 p-3.5 font-mono text-[11px] leading-relaxed text-zinc-900">
                    {data.bill.receiptText}
                  </pre>

                  <div className="mt-3 space-y-1.5 text-xs">
                    {data.bill.items.map((it) => (
                      <div
                        key={it.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-zinc-950/70 px-3 py-2"
                      >
                        <span className="min-w-0 truncate">
                          <strong>{it.quantity}x</strong> {it.productName}
                        </span>
                        <span className="shrink-0 rounded bg-zinc-800 px-2 py-0.5 text-[10px] font-bold text-orange-300">
                          {ORDER_STATUS_LABELS[it.orderStatus]}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Simulador de divisão por pessoas */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 text-xs">
                  <span className="font-bold text-zinc-300">Dividir conta por:</span>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4].map((n) => (
                      <button
                        key={n}
                        onClick={() => setSplitPeople(n)}
                        className={`h-8 w-8 rounded-lg font-black ${
                          splitPeople === n
                            ? 'bg-orange-600 text-white'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {n}x
                      </button>
                    ))}
                    <span className="ml-1 font-black text-amber-300">
                      {formatBRL(Math.ceil(data.bill.balanceDueCents / splitPeople))}
                    </span>
                  </div>
                </div>

                {/* Ação Única na Mesa: Chamar Garçom / Pedir a Conta */}
                <div className="rounded-2xl border border-amber-500/30 bg-zinc-900/80 p-5 text-center">
                  <h3 className="text-sm font-black text-white">Pronto para fechar a conta?</h3>
                  <p className="mt-1 text-xs text-zinc-400">
                    Toque abaixo para chamar o garçom até a <strong>{data.table.code}</strong> com a
                    maquininha ou para pagar no caixa.
                  </p>
                  <button
                    disabled={callingWaiter}
                    onClick={handleRequestBill}
                    className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 py-4 text-sm font-black text-white shadow-lg shadow-orange-600/25 hover:brightness-110 disabled:opacity-60"
                  >
                    <BellRing className="h-5 w-5 shrink-0" />
                    {callingWaiter
                      ? 'Chamando garçom...'
                      : data.table.billRequestedAt
                        ? 'Chamar Garçom Novamente (Pedir a Conta)'
                        : 'Chamar Garçom / Pedir a Conta'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {/* Barra Fixa do Carrinho da Mesa */}
      {view === 'MENU' && cartItems.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800 bg-zinc-900/95 p-3.5 pb-6 backdrop-blur-xl">
          <div className="mx-auto max-w-2xl space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Seu nome (opcional)"
                className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
              <input
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Obs. cozinha"
                className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <button
              disabled={sendingOrder}
              onClick={sendTableOrder}
              className="flex w-full items-center justify-between gap-2 rounded-2xl bg-orange-600 px-4 py-3.5 text-xs font-black text-white shadow-lg shadow-orange-600/30 hover:bg-orange-500 disabled:opacity-60 sm:text-sm"
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                <ShoppingBag className="h-4 w-4 shrink-0" />
                {sendingOrder
                  ? 'Enviando...'
                  : `Enviar p/ ${data.table.code} (${cartItems.reduce((s, i) => s + i.qty, 0)})`}
              </span>
              <span className="shrink-0 whitespace-nowrap">{formatBRL(cartTotalCents)}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
