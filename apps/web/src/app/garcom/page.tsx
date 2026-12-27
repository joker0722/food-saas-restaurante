'use client';
import { FoodArt } from '@/components/FoodArt';
import { can, staffHome, type Staff } from '@/lib/access';


import { useCallback, useEffect, useState } from 'react';
import { formatBRL, type PaymentMethod } from '@food-saas/shared';
import {
  BellRing,
  CheckCircle2,
  ClipboardList,
  LogOut,
  Minus,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { triggerCookieConsentIfNeeded } from '@/components/CookieConsentBanner';
import { apiFetch, logoutSession, setStoredAuth } from '@/lib/api';

interface WaiterTableRow {
  id: string;
  code: string;
  seats: number;
  status: 'FREE' | 'OCCUPIED' | 'BILL_REQUESTED' | 'AWAITING_CLOSE';
  billRequestedAt: string | null;
  openOrdersCount: number;
  openTotalCents: number;
  balanceDueCents: number;
  receiptText: string | null;
  items: Array<{
    id: string;
    orderNumber: number;
    productName: string;
    quantity: number;
    unitPriceCents: number;
    notes: string | null;
    modifiers: Array<{ name: string; priceCents: number }>;
  }>;
}

interface CatalogCategory {
  id: string;
  name: string;
  products: Array<{
    id: string;
    name: string;
    description: string | null;
    priceCents: number;
    isAvailable: boolean;
    modifierGroups: Array<{
      id: string;
      name: string;
      minSelect: number;
      options: Array<{ id: string; name: string; priceCents: number; isDefault: boolean }>;
    }>;
  }>;
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  PIX: 'Pix',
  CREDIT_CARD: 'Crédito',
  DEBIT_CARD: 'Débito',
  CASH: 'Dinheiro',
};

export default function WaiterMobileAppPage() {
  const [user, setUser] = useState<Staff | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  const [tables, setTables] = useState<WaiterTableRow[]>([]);
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [tableTab, setTableTab] = useState<'ORDER' | 'ITEMS' | 'PAY'>('ORDER');

  // Carrinho de pedido / extras tirado pelo garçom
  const [search, setSearch] = useState('');
  const [activeCatId, setActiveCatId] = useState<string>('ALL');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [cart, setCart] = useState<
    Record<
      string,
      { id: string; name: string; priceCents: number; qty: number; modifierOptionIds: string[] }
    >
  >({});
  const [orderNotes, setOrderNotes] = useState('');
  const [sending, setSending] = useState(false);

  // Pagamento pelo garçom
  const [payMethod, setPayMethod] = useState<PaymentMethod>('PIX');
  const [splitPayments, setSplitPayments] = useState<
    Array<{ method: PaymentMethod; amountCents: number }>
  >([]);
  const [splitVal, setSplitVal] = useState('');
  const [cashGiven, setCashGiven] = useState('');
  const [splitPeople, setSplitPeople] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const loadTables = useCallback(async (force = false) => {
    const tbl = await apiFetch<WaiterTableRow[]>('/api/v1/tables', { auth: true, skipCache: force });
    setTables(tbl);
  }, []);

  const loadAll = useCallback(async (force = false) => {
    const [tbl, cat] = await Promise.all([
      apiFetch<WaiterTableRow[]>('/api/v1/tables', { auth: true, skipCache: force }),
      apiFetch<{ categories: CatalogCategory[] }>('/api/v1/catalog', {
        auth: true,
        ttlMs: 60_000,
        skipCache: force,
      }),
    ]);
    setTables(tbl);
    setCategories(cat.categories ?? []);
  }, []);

  useEffect(() => {
    apiFetch<{ user: Staff }>('/api/v1/auth/me', {
      auth: true,
      ttlMs: 30_000,
    })
      .then((res) => {
        if (!can(res.user, 'manage_tables_waiter')) return window.location.replace(staffHome(res.user));
        setUser(res.user);
        return loadAll();
      })
      .catch(() => setUser(null))
      .finally(() => setCheckingAuth(false));
  }, [loadAll]);

  useEffect(() => {
    if (!user) return;
    // Atualiza apenas as mesas periodicamente (evita recarregar catálogo inteiro a cada 6s)
    const timer = setInterval(() => loadTables(true).catch(() => undefined), 6000);
    return () => clearInterval(timer);
  }, [user, loadTables]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const res = await apiFetch<{
        accessToken: string;
        user: Staff;
      }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setStoredAuth(res.accessToken, res.user);
      triggerCookieConsentIfNeeded();
      if (!can(res.user, 'manage_tables_waiter')) return window.location.replace(staffHome(res.user));
      setUser(res.user);
      await loadAll();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Credenciais inválidas');
    }
  };

  const selectedTable = tables.find((t) => t.id === selectedTableId) ?? null;

  const updateCart = (prod: CatalogCategory['products'][number], delta: number) => {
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

  const sendWaiterOrder = async () => {
    if (!selectedTable || cartItems.length === 0) return;
    setSending(true);
    try {
      await apiFetch(`/api/v1/tables/${selectedTable.id}/orders`, {
        method: 'POST',
        auth: true,
        body: JSON.stringify({
          notes: orderNotes.trim() || undefined,
          items: cartItems.map((it) => ({
            productId: it.id,
            quantity: it.qty,
            modifierOptionIds: it.modifierOptionIds,
          })),
        }),
      });
      setCart({});
      setOrderNotes('');
      await loadTables(true);
      setTableTab('ITEMS');
      flash(`Pedido enviado para a cozinha (${selectedTable.code})!`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao enviar pedido');
    } finally {
      setSending(false);
    }
  };

  const removeTableItem = async (itemId: string, productName: string) => {
    if (!selectedTable) return;
    if (confirmRemoveId !== itemId) {
      setConfirmRemoveId(itemId);
      setTimeout(() => setConfirmRemoveId((cur) => (cur === itemId ? null : cur)), 3500);
      return;
    }
    setConfirmRemoveId(null);
    const prevTables = tables;
    setTables((prev) =>
      prev.map((t) =>
        t.id === selectedTable.id ? { ...t, items: t.items.filter((i) => i.id !== itemId) } : t
      )
    );
    try {
      await apiFetch(`/api/v1/tables/${selectedTable.id}/items/${itemId}`, {
        method: 'DELETE',
        auth: true,
      });
      await loadTables(true);
      flash(`Item "${productName}" retirado da comanda!`);
    } catch (err) {
      setTables(prevTables);
      alert(err instanceof Error ? err.message : 'Erro ao retirar item');
    }
  };

  const addSplit = () => {
    const cents = Math.round((Number(splitVal.replace(',', '.')) || 0) * 100);
    if (cents <= 0) return;
    setSplitPayments((p) => [...p, { method: payMethod, amountCents: cents }]);
    setSplitVal('');
  };

  const closeTableBill = async (directMethod?: PaymentMethod) => {
    if (!selectedTable) return;
    const methodToUse = directMethod ?? payMethod;
    const paymentsPayload =
      selectedTable.balanceDueCents === 0
        ? []
        : !directMethod && splitPayments.length > 0
          ? splitPayments
          : [{ method: methodToUse, amountCents: selectedTable.balanceDueCents }];

    const sum = paymentsPayload.reduce((s, p) => s + p.amountCents, 0);
    if (sum < selectedTable.balanceDueCents) {
      alert(`Faltam ${formatBRL(selectedTable.balanceDueCents - sum)} para quitar a conta.`);
      return;
    }

    try {
      const result = await apiFetch<{ receiptCode?: string }>(
        `/api/v1/tables/${selectedTable.id}/close-bill`,
        {
          method: 'POST',
          auth: true,
          body: JSON.stringify({ payments: paymentsPayload }),
        }
      );
      if (result.receiptCode)
        window.prompt(
          'Entregue ao cliente o código privado de cashback dos itens lançados pelo garçom',
          result.receiptCode
        );
      setSplitPayments([]);
      setCashGiven('');
      await loadTables(true);
      setSelectedTableId(null);
      flash(`Conta da ${selectedTable.code} recebida (${METHOD_LABELS[methodToUse]}) e mesa liberada!`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao receber conta');
    }
  };

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        Carregando App do Garçom...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-5">
        <div className="w-full max-w-md rounded-3xl border border-amber-500/30 bg-zinc-900 p-6 shadow-2xl">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 text-white">
              <UtensilsCrossed className="h-6 w-6" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                Salão & Atendimento
              </span>
              <h1 className="text-xl font-black text-white">App do Garçom</h1>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">E-mail</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">Senha</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>
            {loginError && (
              <p className="rounded-xl bg-red-500/15 p-2.5 text-xs text-red-300">{loginError}</p>
            )}
            <button className="w-full rounded-xl bg-orange-600 py-3 text-sm font-black text-white hover:bg-orange-500">
              Entrar no Salão
            </button>
          </form>

          {process.env.NODE_ENV !== 'production' && (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-800 pt-4">
              <button
                type="button"
                onClick={() => {
                  setEmail('caixa@smashhouse.com');
                  setPassword('');
                }}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-bold text-zinc-300"
              >
                Preencher Garçom / Caixa
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmail('dono@smashhouse.com');
                  setPassword('');
                }}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-bold text-zinc-300"
              >
                Preencher Dono
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const callingCount = tables.filter((t) => t.status === 'BILL_REQUESTED').length;
  const cashGivenCents = Math.round((Number(cashGiven.replace(',', '.')) || 0) * 100);
  const cashChangeCents =
    selectedTable && payMethod === 'CASH' && cashGivenCents > selectedTable.balanceDueCents
      ? cashGivenCents - selectedTable.balanceDueCents
      : 0;

  return (
    <div className="staff-mobile min-h-screen w-full overflow-x-clip bg-zinc-950 pb-36 text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white">
              <UtensilsCrossed className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-black text-white">Salão</h1>
              <p className="truncate text-[11px] text-zinc-400">
                {user.name} · {callingCount > 0 ? `${callingCount} mesa(s) chamando!` : 'Salão ao vivo'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {selectedTable && (
              <button
                onClick={() => {
                  setSelectedTableId(null);
                  setCart({});
                  setSplitPayments([]);
                }}
                className="rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs font-bold text-zinc-200"
              >
                ← Mesas
              </button>
            )}
            <button
              onClick={() => loadAll(true)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-300"
              aria-label="Atualizar"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              onClick={() => {
                void logoutSession();
                setUser(null);
              }}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-300 hover:text-red-400"
              aria-label="Sair"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
        <a href="/hub" className="mx-auto block max-w-2xl px-4 pb-2 text-xs font-bold text-orange-300">← Minhas áreas</a>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 px-4 py-4">
        {notice && (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/15 p-3 text-xs font-bold text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{notice}</span>
          </div>
        )}

        {/* VISÃO 1: MAPA DE MESAS DO SALÃO */}
        {!selectedTable ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold">Mesas</h2>
              <span className="text-sm text-zinc-300">{tables.filter(t=>t.status==='FREE').length} livres de {tables.length}</span>
            </div>
            {callingCount > 0 && (
              <div className="flex items-center gap-2.5 rounded-2xl border border-red-500/50 bg-red-500/15 p-3.5 text-xs font-extrabold text-red-200">
                <BellRing className="h-5 w-5 shrink-0 animate-bounce text-red-400" />
                <span>
                  {callingCount} mesa(s) chamando para fechar a conta! Toque na mesa em vermelho.
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              {[...tables].sort((a,b)=>Number(b.status==='BILL_REQUESTED')-Number(a.status==='BILL_REQUESTED')).map((t) => {
                const isCalling = t.status === 'BILL_REQUESTED';
                const occupied = t.status !== 'FREE';
                return (
                  <button
                    key={t.id}
                    onClick={() => {
                      setSelectedTableId(t.id);
                      setTableTab(isCalling ? 'PAY' : occupied ? 'ITEMS' : 'ORDER');
                    }}
                    className={`min-w-0 rounded-2xl border p-4 text-left transition ${
                      isCalling
                        ? 'border-red-500 bg-red-500/15'
                        : occupied
                          ? 'border-amber-500/40 bg-amber-500/10'
                          : 'border-emerald-500/30 bg-zinc-900/70'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-base font-black text-white">{t.code}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[9px] font-black ${
                          isCalling
                            ? 'bg-red-500 text-white'
                            : occupied
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {isCalling ? 'CONTA!' : occupied ? 'OCUPADA' : 'LIVRE'}
                      </span>
                    </div>
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-zinc-400">
                      <Users className="h-3 w-3" /> {t.seats} lug. · {t.items.length} item(ns)
                    </p>
                    <p className="mt-3 text-base font-black text-emerald-400">
                      {occupied ? formatBRL(t.balanceDueCents) : 'Abrir mesa'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* VISÃO 2: ATENDIMENTO DA MESA SELECIONADA */
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-black text-white">{selectedTable.code}</h2>
                  {selectedTable.status === 'BILL_REQUESTED' && (
                    <span className="rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-black text-white">
                      CHAMOU GARÇOM
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400">
                  {selectedTable.items.length} item(ns) na comanda
                </p>
              </div>
              <div className="text-right">
                <span className="block text-[10px] uppercase text-zinc-400">Total na Conta</span>
                <span className="text-xl font-black text-emerald-400">
                  {formatBRL(selectedTable.balanceDueCents)}
                </span>
              </div>
            </div>

            {/* 3 Abas Rápidas do Garçom */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                onClick={() => setTableTab('ORDER')}
                className={`flex items-center justify-center gap-1 rounded-xl py-2.5 text-xs font-extrabold ${
                  tableTab === 'ORDER' ? 'bg-orange-600 text-white' : 'bg-zinc-900 text-zinc-400'
                }`}
              >
                <Plus className="h-3.5 w-3.5" /> Pedido/Extra
              </button>
              <button
                onClick={() => setTableTab('ITEMS')}
                className={`flex items-center justify-center gap-1 rounded-xl py-2.5 text-xs font-extrabold ${
                  tableTab === 'ITEMS' ? 'bg-amber-600 text-white' : 'bg-zinc-900 text-zinc-400'
                }`}
              >
                <ClipboardList className="h-3.5 w-3.5" /> Retirar ({selectedTable.items.length})
              </button>
              <button
                onClick={() => setTableTab('PAY')}
                className={`flex items-center justify-center gap-1 rounded-xl py-2.5 text-xs font-extrabold ${
                  tableTab === 'PAY' ? 'bg-emerald-600 text-white' : 'bg-zinc-900 text-zinc-400'
                }`}
              >
                <Receipt className="h-3.5 w-3.5" /> Receber
              </button>
            </div>

            {/* SUB-ABA A: TIRAR PEDIDO / ADICIONAR EXTRAS PARA A MESA */}
            {tableTab === 'ORDER' && (
              <div className="space-y-4">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-zinc-500" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar item do cardápio..."
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-10 pr-9 text-sm text-white"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Limpar busca"
                      className="absolute right-2.5 top-2.5 rounded-md p-1 text-zinc-400 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Filtro rápido por categoria (1 toque) */}
                {categories.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveCatId('ALL')}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                        activeCatId === 'ALL'
                          ? 'bg-orange-600 text-white'
                          : 'bg-zinc-900 text-zinc-400 hover:text-white'
                      }`}
                    >
                      Todos
                    </button>
                    {categories.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setActiveCatId(c.id)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                          activeCatId === c.id
                            ? 'bg-orange-600 text-white'
                            : 'bg-zinc-900 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}

                {categories
                  .filter((cat) => activeCatId === 'ALL' || cat.id === activeCatId)
                  .map((cat) => {
                  const prods = cat.products.filter(
                    (p) =>
                      p.isAvailable &&
                      (!search.trim() ||
                        p.name.toLowerCase().includes(search.trim().toLowerCase()))
                  );
                  if (prods.length === 0) return null;
                  return (
                    <div key={cat.id} className="space-y-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-orange-400">
                        {cat.name}
                      </h3>
                      {prods.map((p) => {
                        const qty = cart[p.id]?.qty ?? 0;
                        return (
                          <div
                            key={p.id}
                            onClick={() => updateCart(p, 1)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                updateCart(p, 1);
                              }
                            }}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border p-3 transition ${
                              qty > 0
                                ? 'border-orange-500/60 bg-orange-500/10'
                                : 'border-zinc-800 bg-zinc-900/70 hover:border-zinc-700'
                            }`}
                          >
                            <FoodArt product={p} className="size-12 shrink-0 rounded-lg"/>
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-xs font-bold text-white">{p.name}</p>
                              <p className="text-xs font-black text-emerald-400">
                                {formatBRL(p.priceCents)}
                              </p>
                            </div>
                            {qty === 0 ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateCart(p, 1);
                                }}
                                className="shrink-0 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-black text-white"
                              >
                                + Add
                              </button>
                            ) : (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-orange-500/40 bg-zinc-950 p-1"
                              >
                                <button
                                  type="button"
                                  onClick={() => updateCart(p, -1)}
                                  className="rounded bg-zinc-800 p-1 text-white"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>
                                <span className="w-5 text-center text-xs font-black">{qty}</span>
                                <button
                                  type="button"
                                  onClick={() => updateCart(p, 1)}
                                  className="rounded bg-orange-600 p-1 text-white"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}

            {/* SUB-ABA B: VER COMANDA & RETIRAR ITENS */}
            {tableTab === 'ITEMS' && (
              <div className="space-y-2.5">
                {selectedTable.items.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
                    Nenhum item lançado nesta mesa ainda.
                  </p>
                ) : (
                  selectedTable.items.map((it) => (
                    <div
                      key={it.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-extrabold text-white">
                          {it.quantity}x {it.productName}{' '}
                          <span className="text-zinc-500">(#{it.orderNumber})</span>
                        </p>
                        {it.modifiers.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-zinc-400">
                            {it.modifiers.map((m) => m.name).join(', ')}
                          </p>
                        )}
                        <p className="mt-1 text-xs font-black text-emerald-400">
                          {formatBRL(it.unitPriceCents * it.quantity)}
                        </p>
                      </div>
                      <button
                        onClick={() => removeTableItem(it.id, it.productName)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                          confirmRemoveId === it.id
                            ? 'border-red-500 bg-red-600 text-white'
                            : 'border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20'
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />{' '}
                        {confirmRemoveId === it.id ? 'Confirmar?' : 'Retirar'}
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* SUB-ABA C: NOTINHA & RECEBER PAGAMENTO */}
            {tableTab === 'PAY' && (
              <div className="space-y-4">
                {selectedTable.items.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
                    Mesa livre sem saldo a cobrar.
                  </p>
                ) : (
                  <>
                    <pre className="overflow-x-auto rounded-xl bg-amber-50 p-3.5 font-mono text-[11px] leading-relaxed text-zinc-900">
                      {selectedTable.receiptText}
                    </pre>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-3 text-xs">
                      <span className="text-zinc-400">Dividir por:</span>
                      <div className="flex items-center gap-1.5">
                        {[1, 2, 3, 4].map((n) => (
                          <button
                            key={n}
                            onClick={() => setSplitPeople(n)}
                            className={`h-7 w-7 rounded font-black ${
                              splitPeople === n
                                ? 'bg-orange-600 text-white'
                                : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {n}x
                          </button>
                        ))}
                        <span className="ml-1 font-black text-amber-300">
                          {formatBRL(Math.ceil(selectedTable.balanceDueCents / splitPeople))}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-3 rounded-2xl border border-emerald-500/30 bg-zinc-900 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-black uppercase text-zinc-300">
                          Receber em 1 Clique ({selectedTable.code})
                        </p>
                        <span className="text-[10px] text-zinc-400">Toque para quitar na hora</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {(['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              setPayMethod(m);
                              if (splitPayments.length === 0 && m !== 'CASH') {
                                void closeTableBill(m);
                              }
                            }}
                            className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                              payMethod === m
                                ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                                : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-emerald-500/60 hover:text-white'
                            }`}
                          >
                            {METHOD_LABELS[m]}
                          </button>
                        ))}
                      </div>

                      {payMethod === 'CASH' && (
                        <div className="space-y-2 text-xs">
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              { label: 'Exato', val: (selectedTable.balanceDueCents / 100).toFixed(2).replace('.', ',') },
                              { label: 'R$ 50', val: '50' },
                              { label: 'R$ 100', val: '100' },
                              { label: 'R$ 200', val: '200' },
                            ].map((p) => (
                              <button
                                key={p.label}
                                type="button"
                                onClick={() => setCashGiven(p.val)}
                                className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-bold text-zinc-300 hover:border-amber-400 hover:text-white"
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <input
                              value={cashGiven}
                              onChange={(e) => setCashGiven(e.target.value)}
                              placeholder="Valor recebido (R$)"
                              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                            />
                            {cashChangeCents > 0 && (
                              <span className="shrink-0 font-black text-amber-300">
                                Troco: {formatBRL(cashChangeCents)}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="flex gap-2">
                        <input
                          value={splitVal}
                          onChange={(e) => setSplitVal(e.target.value)}
                          placeholder="Dividir? Valor parcial (R$)"
                          className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                        />
                        <button
                          onClick={addSplit}
                          className="shrink-0 rounded-xl bg-zinc-800 px-3 py-2 text-xs font-bold text-white"
                        >
                          + Parte
                        </button>
                      </div>

                      {splitPayments.length > 0 && (
                        <div className="space-y-1 text-xs">
                          {splitPayments.map((sp, i) => (
                            <div
                              key={i}
                              className="flex items-center justify-between rounded-lg bg-zinc-950 px-3 py-1.5"
                            >
                              <span>
                                {METHOD_LABELS[sp.method]}: <strong>{formatBRL(sp.amountCents)}</strong>
                              </span>
                              <button
                                onClick={() =>
                                  setSplitPayments((prev) => prev.filter((_, idx) => idx !== i))
                                }
                                className="text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <button
                        onClick={() => void closeTableBill()}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3.5 text-sm font-black text-white shadow-lg shadow-emerald-600/25 hover:bg-emerald-500"
                      >
                        <CheckCircle2 className="h-5 w-5" /> Receber{' '}
                        {formatBRL(selectedTable.balanceDueCents)} & Liberar Mesa
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Barra Fixa de Envio de Pedido do Garçom */}
      {selectedTable && tableTab === 'ORDER' && cartItems.length > 0 && (
        <div className="safe-actions fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800 bg-zinc-900/95 p-3.5 pb-6 backdrop-blur-xl">
          <div className="mx-auto max-w-2xl space-y-2">
            <input
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Obs. para a cozinha (ex.: sem cebola, ponto bem passado)"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <button
              disabled={sending}
              onClick={sendWaiterOrder}
              className="flex w-full items-center justify-between gap-2 rounded-2xl bg-orange-600 px-4 py-3.5 text-xs font-black text-white shadow-lg sm:text-sm"
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                <ShoppingBag className="h-4 w-4 shrink-0" />
                {sending
                  ? 'Enviando...'
                  : `Lançar na ${selectedTable.code} (${cartItems.reduce((s, i) => s + i.qty, 0)} itens)`}
              </span>
              <span className="shrink-0 whitespace-nowrap">{formatBRL(cartTotalCents)}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
