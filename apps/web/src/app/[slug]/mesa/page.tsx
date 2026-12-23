'use client';
import {Wallet} from '@/components/Wallet';


import { use, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatBRL } from '@food-saas/shared';
import {
  CheckCircle2,
  Flame,
  Hash,
  Minus,
  Plus,
  ShoppingBag,
  Sparkles,
  Utensils,
  X,
} from 'lucide-react';
import { FoodArt } from '@/components/FoodArt';
import { MenuFilters, normalizeSearch } from '@/components/MobileMenu';
import { API_URL } from '@/lib/api';

interface SalonMenuPayload {
  tenant: {
    id: string;
    name: string;
    slug: string;
    isOpen: boolean;
    estimatedMinutesMin: number;
    estimatedMinutesMax: number;
  };
  tables: Array<{ id: string; code: string; seats: number }>;
  categories: Array<{
    id: string;
    name: string;
    products: Array<{
      id: string;
      name: string;
      description: string | null;
      priceCents: number;
      imageUrl?: string | null;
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

/**
 * Cardápio de Mesa sem Login e sem necessidade de plaquinha numerada por mesa!
 * O cliente escaneia 1 único QR Code do salão, escolhe o que quer e, ao clicar em
 * "Finalizar Pedido", informa o número da mesa onde está sentado!
 */
export default function GenericSalonTableMenuPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const router = useRouter();
  const [data, setData] = useState<SalonMenuPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<
    Record<
      string,
      { id: string; name: string; priceCents: number; qty: number; modifierOptionIds: string[] }
    >
  >({});

  // Modal de Finalizar Pedido -> pede o número da mesa!
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [orderError,setOrderError] = useState('');
  const [tableNumber, setTableNumber] = useState('');
  const [pin,setPin]=useState('');
  const [redeem,setRedeem]=useState(false);
  const [customerName, setCustomerName] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadSalon = useCallback(async () => {
    try {
      const res = await fetch(
        `${API_URL}/api/v1/public/${encodeURIComponent(slug)}/salon-menu`,
        { cache: 'no-store' }
      );
      if (!res.ok) throw new Error(res.status === 403 ? 'Pedidos na mesa estão desativados nesta loja.' : 'Restaurante não encontrado');
      const json = (await res.json()) as SalonMenuPayload;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar cardápio do salão');
    }
  }, [slug]);

  useEffect(() => {
    loadSalon();
  }, [loadSalon]);

  const updateCart = (
    prod: SalonMenuPayload['categories'][number]['products'][number],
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
  const count = cartItems.reduce((sum,item)=>sum+item.qty,0);
  const cartTotalCents = cartItems.reduce((s, it) => s + it.priceCents * it.qty, 0);

  const submitSalonOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tableNumber.trim() || cartItems.length === 0) return;
    setOrderError('');
    setSubmitting(true);
    try {
      const res = await fetch(
        `${API_URL}/api/v1/public/${encodeURIComponent(slug)}/salon-orders`,
        {
          method: 'POST', credentials:'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tableNumber: tableNumber.trim(),
            pin,redeemCashback:redeem,customerName: customerName.trim() || undefined,
            notes: notes.trim() || undefined,
            items: cartItems.map((it) => ({
              productId: it.id,
              quantity: it.qty,
              modifierOptionIds: it.modifierOptionIds,
            })),
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Erro ao enviar pedido' }));
        throw new Error(err.message);
      }
      const json = (await res.json()) as { qrToken: string; tableCode: string };
      // Redireciona direto para a comanda da mesa escolhida (já com notinha e botão chamar garçom!)
      router.push(`/mesa/${json.qrToken}`);
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Erro ao finalizar pedido na mesa');
    } finally {
      setSubmitting(false);
    }
  };

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-6 text-center text-sm text-red-300">
        {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        Abrindo cardápio da mesa...
      </div>
    );
  }

  const groups = data.categories.filter(c=>category==='ALL'||c.id===category)
    .map(c=>({...c,products:c.products.filter(p=>normalizeSearch(p.name+' '+(p.description||'')).includes(normalizeSearch(search)))}))
    .filter(c=>c.products.length);

  return (
    <div className="salon min-h-screen w-full overflow-x-clip bg-zinc-950 pb-36 text-zinc-100">
      {/* Cabeçalho Salão — Zero Login */}
      <header className="border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-600 text-white shadow-lg shadow-orange-600/25">
              <Flame className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h1 className="text-base font-black text-white">{data.tenant.name}</h1>
                <span className="shrink-0 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black text-emerald-300">
                  NO SALÃO
                </span>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                Escolha a mesa ao finalizar.
              </p>
            </div>
          </div>
        </div>
      </header>
      <Wallet slug={slug} table refresh={cart} setPin={setPin} redeem={redeem} setRedeem={setRedeem}/>

      <main className="mx-auto max-w-2xl px-4">
        <MenuFilters id="salon-filters" categories={data.categories} active={category} select={setCategory} search={search} change={setSearch}/>
        {!groups.length && <p className="py-5 text-center text-zinc-400">Nenhum item encontrado.</p>}
        {groups.map((cat) => (
          <section key={cat.id} className="mb-6 space-y-2.5">
            <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-white">
              <Sparkles className="size-4 text-orange-400" /> {cat.name}
            </h2>
            <div className="space-y-2">
              {cat.products.map((p) => {
                const qty = cart[p.id]?.qty ?? 0;
                return (
                  <div
                    key={p.id}
                    className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 rounded-2xl border border-zinc-800 bg-zinc-900/75 p-3 transition hover:border-zinc-700"
                  >
                    <FoodArt product={p} className="row-span-2 size-[clamp(68px,21vw,105px)] rounded-xl bg-zinc-950/60"/>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white">{p.name}</h3>
                      {p.description && (
                        <p className="mt-0.5 line-clamp-2 text-xs text-zinc-400">{p.description}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <p className="text-sm font-extrabold text-orange-300">
                        {formatBRL(p.priceCents)}
                      </p>
                    {qty === 0 ? (
                      <button
                        onClick={() => updateCart(p, 1)}
                        aria-label={'Pedir '+p.name} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-orange-400 px-3 text-sm font-bold text-black"
                      >
                        <Plus className="h-4 w-4" /> Pedir
                      </button>
                    ) : (
                      <div className="flex shrink-0 items-center rounded-xl border border-orange-500/40 bg-zinc-950">
                        <button
                          onClick={() => updateCart(p, -1)}
                          aria-label={'Diminuir '+p.name} className="grid size-11 place-items-center rounded-xl text-orange-300"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-5 text-center text-xs font-black text-white">{qty}</span>
                        <button
                          onClick={() => updateCart(p, 1)}
                          aria-label={'Aumentar '+p.name} disabled={qty>=50} className="grid size-11 place-items-center rounded-xl text-orange-300"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </main>

      {/* Barra Fixa de Finalizar Pedido */}
      {cartItems.length > 0 && (
        <div className="safe-actions fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800 bg-zinc-900/95 p-4 pb-6 backdrop-blur-xl">
          <div className="mx-auto max-w-2xl">
            <button
              onClick={() => setConfirmOpen(true)}
              className="flex w-full items-center justify-between gap-2 rounded-2xl bg-gradient-to-r from-orange-600 to-amber-500 px-5 py-4 text-sm font-black text-white shadow-xl shadow-orange-600/30 hover:brightness-110"
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 shrink-0" />
                Finalizar · {count} {count===1?'item':'itens'}
              </span>
              <span className="rounded-lg bg-black/20 px-2.5 py-0.5">
                {formatBRL(cartTotalCents)}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* MODAL FINALIZAR PEDIDO: INFORME O NÚMERO DA MESA */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <form
            onSubmit={submitSalonOrder}
            className="safe-actions max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-zinc-900 p-5 pb-8 shadow-2xl sm:rounded-3xl sm:p-6"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-600/20 text-orange-400">
                  <Hash className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">Qual é a sua mesa?</h3>
                  <p className="text-[11px] text-zinc-400">
                    Confira os itens antes de enviar.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-28 space-y-1 overflow-auto rounded-xl bg-zinc-950/70 p-3 text-[13px]">
              {cartItems.map(item=><div key={item.id} className="flex justify-between gap-3"><span>{item.qty} × {item.name}</span><span className="whitespace-nowrap font-bold">{formatBRL(item.priceCents*item.qty)}</span></div>)}
            </div>
            {orderError && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-200">{orderError}</p>}
            {!data.tables.length && <p className="text-sm text-amber-300">Nenhuma mesa disponível. Fale com a equipe do salão.</p>}
            {/* Botões rápidos de mesas cadastradas */}
            {data.tables.length > 0 && (
              <div>
                <p className="mb-2 text-[11px] font-bold uppercase text-zinc-400">
                  Toque na sua mesa ou digite o número
                </p>
                <div className="grid max-h-32 grid-cols-4 gap-2 overflow-y-auto">
                  {data.tables.map((t) => {
                    const active = tableNumber.toUpperCase() === t.code.toUpperCase();
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={active} onClick={() => setTableNumber(t.code)}
                        className={`min-h-11 rounded-xl border py-2 text-sm font-black transition ${
                          active
                            ? 'border-orange-500 bg-orange-500/20 text-orange-200'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        {t.code.replace(/^MESA\s*/i, '')}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-300">
                Número da Mesa *
              </label>
              <input
                required
                aria-label="Número da mesa" maxLength={24} inputMode="numeric"
                value={tableNumber}
                onChange={(e) => setTableNumber(e.target.value)}
                placeholder="Ex.: 04 ou MESA 04"
                className="w-full rounded-xl border border-orange-500/50 bg-zinc-950 px-4 py-3 text-center text-lg font-black text-white focus:border-orange-400 focus:outline-none"
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Seu nome (opcional)"
                className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-xs text-white"
              />
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Obs. cozinha"
                className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-xs text-white"
              />
            </div>

            <button
              disabled={submitting || !tableNumber.trim() || !data.tables.length}
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3.5 text-sm font-black text-white shadow-lg shadow-emerald-600/25 hover:bg-emerald-500 disabled:opacity-50"
            >
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              {submitting
                ? 'Enviando para a cozinha...'
                : `Confirmar Pedido (${formatBRL(cartTotalCents)})`}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
