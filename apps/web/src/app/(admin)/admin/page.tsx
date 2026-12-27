'use client';
import { can, staffHome, hasPanel, type Staff } from '@/lib/access';


import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  formatBRL,
  ORDER_STATUS_LABELS,
  type OrderDTO,
  type OrderStatus,
  type PermissionKey,
} from '@food-saas/shared';
import {
  AlertTriangle,
  BarChart3,
  Calculator,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Download,
  Flame,
  Gift,
  LogOut,
  Package,
  Power,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Store,
  TrendingUp,
  Utensils,
  Wallet,
} from 'lucide-react';
import { API_URL, apiFetch, invalidateApiCache, logoutSession } from '@/lib/api';
import { MesaFlowLogo } from '@/components/MesaFlowLogo';
import {
  MenuMarginCalculator,
  type CatalogProductWithRecipe,
  type IngredientOption,
} from '@/components/MenuMarginCalculator';
import { CatalogAndTeamTab } from '@/components/admin/CatalogAndTeamTab';
import { TablesAndCouriersTab } from '@/components/admin/TablesAndCouriersTab';
import { MarketingCrmTab } from '@/components/admin/MarketingCrmTab';
import { FinanceDreTab } from '@/components/admin/FinanceDreTab';
import { AuditLogTab } from '@/components/admin/AuditAndInvoicesSection';
import { DownloadsTab } from '@/components/admin/DownloadsTab';
import {
  OperationsCharts,
  type OperationsChartsData,
} from '@/components/admin/OperationsCharts';

type AdminTab =
  | 'OVERVIEW'
  | 'MARGINS'
  | 'CATALOG_TEAM'
  | 'TABLES'
  | 'MARKETING'
  | 'FINANCE'
  | 'INVENTORY'
  | 'CASH'
  | 'AUDIT'
  | 'DOWNLOADS';

interface BottleneckMetrics {
  totalOrders: number;
  totalRevenueCents: number;
  averageTicketCents: number;
  avgAcceptedToKitchenMin: number;
  avgKitchenToReadyMin: number;
  avgReadyToDeliveryMin: number;
  activeInKitchen: number;
  readyForDispatch: number;
}

interface CmvRow {
  productId: string;
  productName: string;
  priceCents: number;
  cmvCents: number;
  cmvPercent: number;
  marginPercent: number;
  lowMarginAlert: boolean;
}

interface CashHistoryRow {
  id: string;
  openedAt: string;
  closedAt: string | null;
  openingCents: number;
  closingCents: number | null;
  expectedCents: number | null;
  differenceCents: number | null;
  openedBy: { name: string };
}

interface EntitlementsResponse {
  planCode: string;
  planName: string;
  subscriptionStatus: string;
  isWriteBlocked: boolean;
  limits: { maxUsers: number; maxTables: number; maxLocations: number };
  usage: { activeUsersCount: number };
  features: Record<string, { key: string; enabled: boolean; source: string }>;
  catalogFlags: Array<{
    key: string;
    name: string;
    description: string | null;
    isAddon: boolean;
    addonPriceCents: number | null;
  }>;
}

interface CatalogResponse {
  categories: Array<{
    id: string;
    name: string;
    products: CatalogProductWithRecipe[];
  }>;
}

function AdminDashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get('tab') as AdminTab | null;

  const [me, setMe] = useState<Staff | null>(null);
  const [pinned,pin]=useState<string[]>([]);
  useEffect(()=>{if(me)try{pin(JSON.parse(localStorage.getItem('tabs:'+me.id)||'[]'))}catch{}},[me]);
  const [requestedTab, setTab] = useState<AdminTab>(
    initialTabParam &&
      [
        'OVERVIEW',
        'MARGINS',
        'CATALOG_TEAM',
        'TABLES',
        'MARKETING',
        'FINANCE',
        'INVENTORY',
        'CASH',
        'AUDIT',
        'DOWNLOADS',
      ].includes(initialTabParam)
      ? initialTabParam
      : 'OVERVIEW'
  );
  const [orders, setOrders] = useState<OrderDTO[]>([]);
  const [metrics, setMetrics] = useState<BottleneckMetrics | null>(null);
  const [charts, setCharts] = useState<OperationsChartsData | null>(null);
  const [catalogProducts, setCatalogProducts] = useState<CatalogProductWithRecipe[]>([]);
  const [ingredients, setIngredients] = useState<IngredientOption[]>([]);
  const [editingCostCents, setEditingCostCents] = useState<Record<string, string>>({});
  const [cmv, setCmv] = useState<CmvRow[]>([]);
  const [cashHistory, setCashHistory] = useState<CashHistoryRow[]>([]);
  const [saas, setSaas] = useState<EntitlementsResponse | null>(null);
  const [storeOpen, setStoreOpen] = useState<boolean | null>(null);
  const [togglingStore, setTogglingStore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [savedIngredientId, setSavedIngredientId] = useState<string | null>(null);
  const [orderStatusFilter, setOrderStatusFilter] = useState<'ALL' | 'PAID' | 'IN_KITCHEN' | 'READY' | 'OUT_FOR_DELIVERY'>('ALL');
  const [orderSearch, setOrderSearch] = useState('');
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const loadedSectionsRef = useRef<Set<string>>(new Set());

  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async (user: Staff, force = false) => {
    if (!can(user, 'view_operations')) return;
    if (!force && loadedSectionsRef.current.has('OVERVIEW')) return;
    const opts = { auth: true, skipCache: force };
    const [ord, met, ch] = await Promise.all([
      apiFetch<OrderDTO[]>('/api/v1/orders?limit=30', opts),
      apiFetch<BottleneckMetrics>('/api/v1/orders/metrics/bottlenecks', opts),
      apiFetch<OperationsChartsData>('/api/v1/orders/metrics/charts', opts),
    ]);
    setOrders(ord);
    setMetrics(met);
    setCharts(ch);
    loadedSectionsRef.current.add('OVERVIEW');
  }, []);

  const loadCatalogAndInventory = useCallback(async (user: Staff, force = false) => {
    const margins = can(user, 'view_margins');
    const inventory = can(user, 'manage_inventory');
    if (!margins && !inventory) return;
    if (!force && loadedSectionsRef.current.has('INVENTORY')) return;
    const opts = { auth: true, skipCache: force };
    const [cat, ing, cmvRes] = await Promise.all([
      apiFetch<CatalogResponse>('/api/v1/catalog', opts),
      apiFetch<IngredientOption[]>('/api/v1/inventory/ingredients', opts),
      inventory ? apiFetch<CmvRow[]>('/api/v1/inventory/cmv', opts).catch(() => []) : [],
    ]);
    setCatalogProducts(cat ? cat.categories.flatMap((c) => c.products) : []);
    setIngredients(ing);
    setEditingCostCents(
      Object.fromEntries(
        ing.map((i) => [i.id, (i.unitCostCents / 100).toFixed(2).replace('.', ',')])
      )
    );
    setCmv(cmvRes);
    loadedSectionsRef.current.add('INVENTORY');
  }, []);

  const loadCash = useCallback(async (user: Staff, force = false) => {
    if (!can(user, 'manage_cash_register')) return;
    if (!force && loadedSectionsRef.current.has('CASH')) return;
    const cash = await apiFetch<CashHistoryRow[]>('/api/v1/cash-register/history', {
      auth: true,
      skipCache: force,
    });
    setCashHistory(cash);
    loadedSectionsRef.current.add('CASH');
  }, []);

  const loadCore = useCallback(async (force = false) => {
    setError(null);
    if (force) {
      setRefreshing(true);
      invalidateApiCache();
      loadedSectionsRef.current.clear();
    }
    try {
      const { user } = await apiFetch<{ user: Staff }>('/api/v1/auth/me', {
        auth: true,
        skipCache: force,
        ttlMs: 30_000,
      });
      if (!hasPanel(user)) return router.replace(staffHome(user));
      setMe(user);

      const tasks: Array<Promise<unknown>> = [
        apiFetch<EntitlementsResponse>('/api/v1/saas/entitlements', {
          auth: true,
          skipCache: force,
          ttlMs: 30_000,
        })
          .then((ent) => setSaas(ent))
          .catch(() => null),
      ];

      if (can(user, 'manage_team')) {
        tasks.push(
          apiFetch<{ isOpen: boolean }>('/api/v1/tenants/settings', {
            auth: true,
            skipCache: force,
            ttlMs: 15_000,
          })
            .then((s) => setStoreOpen(s.isOpen))
            .catch(() => null)
        );
      }

      if (requestedTab === 'OVERVIEW') tasks.push(loadOverview(user, force));
      else if (requestedTab === 'MARGINS' || requestedTab === 'INVENTORY')
        tasks.push(loadCatalogAndInventory(user, force));
      else if (requestedTab === 'CASH') tasks.push(loadCash(user, force));

      await Promise.all(tasks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar painel');
    } finally {
      setRefreshing(false);
    }
  }, [router, requestedTab, loadOverview, loadCatalogAndInventory, loadCash]);

  const loadAll = useCallback(async () => {
    await loadCore(true);
  }, [loadCore]);

  useEffect(() => {
    void loadCore(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!me) return;
    if (requestedTab === 'OVERVIEW') void loadOverview(me, false);
    else if (requestedTab === 'MARGINS' || requestedTab === 'INVENTORY')
      void loadCatalogAndInventory(me, false);
    else if (requestedTab === 'CASH') void loadCash(me, false);
  }, [me, requestedTab, loadOverview, loadCatalogAndInventory, loadCash]);

  const toggleStoreOpen = async () => {
    if (storeOpen === null || togglingStore) return;
    const next = !storeOpen;
    setStoreOpen(next);
    setTogglingStore(true);
    try {
      await apiFetch('/api/v1/tenants/settings', {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ isOpen: next }),
      });
    } catch (err) {
      setStoreOpen(!next);
      alert(err instanceof Error ? err.message : 'Erro ao alterar status da loja');
    } finally {
      setTogglingStore(false);
    }
  };

  const advanceStatus = async (orderId: string, status: OrderStatus) => {
    const previous = orders;
    // Atualização otimista instantânea (0ms)
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status } : o)));
    try {
      await apiFetch(`/api/v1/orders/${orderId}/status`, {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ status }),
      });
      if (me) {
        loadedSectionsRef.current.delete('OVERVIEW');
        void loadOverview(me, true);
      }
    } catch (err) {
      setOrders(previous);
      alert(err instanceof Error ? err.message : 'Erro ao atualizar pedido');
    }
  };

  const updateIngredientCost = async (ingredientId: string) => {
    const raw = editingCostCents[ingredientId] ?? '0';
    const cents = Math.round(Number(raw.replace(',', '.')) * 100);
    if (!Number.isFinite(cents) || cents < 0) return;
    setIngredients((prev) =>
      prev.map((i) => (i.id === ingredientId ? { ...i, unitCostCents: cents } : i))
    );
    try {
      await apiFetch(`/api/v1/inventory/ingredients/${ingredientId}`, {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ unitCostCents: cents }),
      });
      setSavedIngredientId(ingredientId);
      setTimeout(() => setSavedIngredientId((cur) => (cur === ingredientId ? null : cur)), 1800);
      if (me) {
        loadedSectionsRef.current.delete('INVENTORY');
        void loadCatalogAndInventory(me, true);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao atualizar custo do insumo');
    }
  };

  const exportCashCsv = async () => {
    
    const res = await fetch(`${API_URL}/api/v1/cash-register/export.csv`, {
      credentials: 'include',
    });
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fechamento-caixa.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const visibleTabs = useMemo(() => {
    if (!me) return [];
    const list = ([
      { id: 'OVERVIEW', label: 'Operação', icon: BarChart3, perm: 'view_operations' },
      { id: 'MARGINS', label: 'Margem', icon: Calculator, perm: 'view_margins' },
      { id: 'CATALOG_TEAM', label: 'Loja & Equipe', icon: Store, perm: 'manage_team' },
      { id: 'TABLES', label: 'Mesas & Motoboys', icon: Utensils, perm: 'manage_tables_waiter' },
      { id: 'MARKETING', label: 'Cupons & CRM', icon: Gift, perm: 'manage_marketing' },
      { id: 'FINANCE', label: 'DRE & Compras', icon: TrendingUp, perm: 'manage_finance' },
      { id: 'INVENTORY', label: 'Estoque & CMV', icon: Package, perm: 'manage_inventory' },
      { id: 'CASH', label: 'Caixa Cego', icon: Wallet, perm: 'manage_cash_register' },
      { id: 'AUDIT', label: 'Auditoria', icon: ShieldAlert, perm: 'view_audit' },
      { id: 'DOWNLOADS', label: 'Instalação', icon: Download, perm: undefined },
    ] as ReadonlyArray<{
      id: AdminTab;
      label: string;
      icon: typeof BarChart3;
      perm?: PermissionKey;
    }>).filter((t) =>
      t.id === 'CATALOG_TEAM'
        ? can(me, 'manage_catalog', 'manage_team')
        : t.perm
          ? can(me, t.perm)
          : me.role === 'OWNER' || me.role === 'MANAGER'
    );
    return [...list].sort(
      (a, b) => Number(pinned.includes(b.id)) - Number(pinned.includes(a.id))
    );
  }, [me, pinned]);

  useEffect(() => {
    if (!visibleTabs.length) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const num = e.key === '0' ? 10 : Number(e.key);
      if (num >= 1 && num <= visibleTabs.length) {
        e.preventDefault();
        setTab(visibleTabs[num - 1].id);
        window.scrollTo({ top: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visibleTabs]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((ord) => {
      if (orderStatusFilter !== 'ALL' && ord.status !== orderStatusFilter) return false;
      if (!q) return true;
      return (
        String(ord.number).includes(q) ||
        (ord.customerName ?? '').toLowerCase().includes(q) ||
        ord.items.some((i) => i.productName.toLowerCase().includes(q))
      );
    });
  }, [orders, orderStatusFilter, orderSearch]);

  if (!me) return <main className="p-8 text-center text-zinc-300">{error || 'Verificando seu acesso…'} <Link href="/login">Entrar</Link></main>;
  const tab = visibleTabs.find(t => t.id === requestedTab)?.id ?? visibleTabs[0]?.id;

  return (
    <div className="min-h-screen w-full overflow-x-clip pb-24 text-zinc-100">
      <header className="admin-mobile sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <MesaFlowLogo size={40} />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-sm font-extrabold tracking-tight text-white sm:text-base">
                    {me.tenantName}
                  </h1>
                  <span className="hidden rounded-md border border-orange-500/30 bg-orange-500/10 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-orange-300 sm:inline-block">
                    MesaFlow · WOW Systems
                  </span>
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                  <span>Plano:</span>
                  <strong className="rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] text-orange-300">
                    {saas?.planName ?? '...'}
                  </strong>
                </p>
              </div>
            </div>

            {/* Ações rápidas mobile (Refresh + Sair) alinhadas no topo direito */}
            <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
              <button
                onClick={loadAll}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-300 hover:text-white"
                aria-label="Atualizar"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
              <button
                onClick={async () => {
                  await logoutSession();
                  router.push('/login');
                }}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-300 hover:text-red-400"
                aria-label="Sair"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {storeOpen !== null && (
              <button
                type="button"
                disabled={togglingStore}
                onClick={toggleStoreOpen}
                title="Abrir ou fechar a loja em 1 clique"
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                  storeOpen
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    : 'border-red-500/40 bg-red-500/15 text-red-300 hover:bg-red-500/25'
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                {storeOpen ? 'Loja Aberta' : 'Loja Fechada'}
              </button>
            )}
            {can(me, 'manage_tables_waiter') && (
              <Link
                href="/garcom"
                className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1.5 text-xs font-semibold text-zinc-300 hover:border-orange-500/60 hover:text-white md:inline-flex"
              >
                <Utensils className="h-3.5 w-3.5 text-orange-400" /> Salão
              </Link>
            )}
            {can(me, 'view_kds') && (
              <Link
                href="/cozinha"
                className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1.5 text-xs font-semibold text-zinc-300 hover:border-orange-500/60 hover:text-white md:inline-flex"
              >
                <ChefHat className="h-3.5 w-3.5 text-orange-400" /> Cozinha
              </Link>
            )}
            <Link
              href="/hub"
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-center text-xs font-semibold text-zinc-300 hover:border-zinc-600 hover:text-white sm:flex-none"
            >
              Minhas áreas
            </Link>
            <Link
              href={'/' + me.tenantSlug}
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-center text-xs font-semibold text-zinc-300 hover:border-zinc-600 hover:text-white sm:flex-none"
            >
              Ver Cardápio
            </Link>
            <button
              onClick={loadAll}
              disabled={refreshing}
              className="hidden rounded-lg border border-zinc-700 p-2 text-zinc-300 hover:text-white disabled:opacity-50 sm:inline-flex"
              aria-label="Atualizar"
              title="Atualizar dados"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={async () => {
                await logoutSession();
                router.push('/login');
              }}
              className="hidden rounded-lg border border-zinc-700 p-2 text-zinc-300 hover:text-red-400 sm:inline-flex"
              aria-label="Sair"
              title="Sair"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mx-auto flex max-w-6xl items-center gap-1 px-4 pb-3 pt-1 sm:px-6">
          <button
            type="button"
            aria-label="Rolar abas para a esquerda"
            onClick={() => tabsScrollRef.current?.scrollBy({ left: -240, behavior: 'smooth' })}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-orange-500 hover:text-white sm:hidden"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div
            ref={tabsScrollRef}
            onWheel={(e) => {
              if (window.innerWidth < 640 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.currentTarget.scrollLeft += e.deltaY;
              }
            }}
            className="flex flex-1 gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
          >
            <button
              type="button"
              title="Fixar ou desafixar a aba atual no início da barra"
              className="shrink-0 rounded-xl border border-zinc-800 bg-zinc-900/80 px-2.5 py-2 text-xs font-bold text-orange-300 hover:border-orange-500/60"
              onClick={() => {
                if (!tab) return;
                const list = pinned.includes(tab) ? pinned.filter((x) => x !== tab) : [tab, ...pinned];
                pin(list);
                localStorage.setItem('tabs:' + me.id, JSON.stringify(list));
              }}
            >
              {tab && pinned.includes(tab) ? '★ Fixada' : '☆ Fixar'}
            </button>
            {visibleTabs.map((t, idx) => {
              const Icon = t.icon;
              const shortcut = idx < 9 ? `Alt+${idx + 1}` : idx === 9 ? 'Alt+0' : '';
              return (
                <button
                  key={t.id}
                  aria-pressed={tab === t.id}
                  title={shortcut ? `${t.label} (${shortcut})` : t.label}
                  onClick={(e) => {
                    setTab(t.id);
                    e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' });
                    window.scrollTo({ top: 0 });
                  }}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold transition sm:px-3.5 ${
                    tab === t.id
                      ? 'bg-orange-600 text-white shadow-md shadow-orange-600/25'
                      : 'bg-zinc-900/70 text-zinc-400 hover:bg-zinc-800 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" /> {t.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-label="Rolar abas para a direita"
            onClick={() => tabsScrollRef.current?.scrollBy({ left: 240, behavior: 'smooth' })}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-orange-500 hover:text-white sm:hidden"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {error && (
          <div className="mb-6 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
            {error}
          </div>
        )}

        {saas?.isWriteBlocked && (
          <div className="mb-6 flex items-center gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-xs text-red-200">
            <AlertTriangle className="h-5 w-5 shrink-0 text-red-400" />
            <span>
              <strong>Assinatura pendente:</strong> o modo somente leitura foi ativado pelo
              administrador da plataforma. Regularize a mensalidade para liberar o PDV e edições.
            </span>
          </div>
        )}

        {tab === 'OVERVIEW' && (
          <div className="space-y-8">
            {metrics && (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
                <div className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5">
                  <p className="text-xs text-zinc-400">Faturamento (24h)</p>
                  <p className="mt-1 text-2xl font-black text-emerald-400">
                    {formatBRL(metrics.totalRevenueCents)}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    {metrics.totalOrders} {metrics.totalOrders === 1 ? 'pedido' : 'pedidos'} · Ticket{' '}
                    {formatBRL(metrics.averageTicketCents)}
                  </p>
                </div>
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
                  <p className="text-xs text-zinc-400">Gargalo: Aceito → Chapa</p>
                  <p className="mt-1 text-2xl font-black text-white">
                    {metrics.avgAcceptedToKitchenMin} min
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">{metrics.activeInKitchen} na cozinha</p>
                </div>
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
                  <p className="text-xs text-zinc-400">Gargalo: Chapa → Pronto</p>
                  <p className="mt-1 text-2xl font-black text-amber-400">
                    {metrics.avgKitchenToReadyMin} min
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">Meta Smash: até 12 min</p>
                </div>
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
                  <p className="text-xs text-zinc-400">Gargalo: Pronto → Entrega</p>
                  <p className="mt-1 text-2xl font-black text-sky-400">
                    {metrics.avgReadyToDeliveryMin} min
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    {metrics.readyForDispatch} aguardando motoboy
                  </p>
                </div>
              </div>
            )}

            <OperationsCharts charts={charts} bottlenecks={metrics} />

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
                  Pedidos Recentes (Gestor Unificado)
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: `Todos (${orders.length})` },
                      { id: 'PAID', label: `Novos (${orders.filter((o) => o.status === 'PAID').length})` },
                      { id: 'IN_KITCHEN', label: `Chapa (${orders.filter((o) => o.status === 'IN_KITCHEN').length})` },
                      { id: 'READY', label: `Prontos (${orders.filter((o) => o.status === 'READY').length})` },
                      { id: 'OUT_FOR_DELIVERY', label: `Entrega (${orders.filter((o) => o.status === 'OUT_FOR_DELIVERY').length})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setOrderStatusFilter(f.id)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                        orderStatusFilter === f.id
                          ? 'bg-orange-600 text-white'
                          : 'bg-zinc-950 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
                    <input
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Buscar # ou cliente..."
                      className="w-40 rounded-lg border border-zinc-800 bg-zinc-950 py-1 pl-7 pr-2 text-xs text-white focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
              {filteredOrders.length === 0 ? (
                <p className="py-8 text-center text-sm text-zinc-500">
                  {orders.length === 0
                    ? 'Nenhum pedido registrado ainda. Faça um pedido teste no Cardápio Digital!'
                    : 'Nenhum pedido encontrado para este filtro.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {filteredOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-black text-white">#{ord.number}</span>
                          <span className="rounded bg-zinc-800 px-2 py-0.5 text-[11px] font-bold text-zinc-300">
                            {ord.channel}
                          </span>
                          <span className="rounded bg-orange-500/20 px-2 py-0.5 text-[11px] font-bold text-orange-300">
                            {ORDER_STATUS_LABELS[ord.status]}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-zinc-400">
                          {ord.customerName ?? 'Balcão'} ·{' '}
                          {ord.items.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="font-bold text-emerald-400">
                          {formatBRL(ord.totalCents)}
                        </span>
                        {ord.status === 'PAID' && (
                          <button
                            onClick={() => advanceStatus(ord.id, 'IN_KITCHEN')}
                            className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Iniciar Chapa
                          </button>
                        )}
                        {ord.status === 'IN_KITCHEN' && (
                          <button
                            onClick={() => advanceStatus(ord.id, 'READY')}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Marcar Pronto
                          </button>
                        )}
                        {ord.status === 'READY' && (
                          <button
                            onClick={() =>
                              advanceStatus(
                                ord.id,
                                ord.channel === 'DELIVERY' ? 'OUT_FOR_DELIVERY' : 'COMPLETED'
                              )
                            }
                            className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            {ord.channel === 'DELIVERY' ? 'Despachar' : 'Concluir'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'MARGINS' && (
          <MenuMarginCalculator
            products={catalogProducts}
            ingredients={ingredients}
            onSaved={loadAll}
          />
        )}

        {tab === 'CATALOG_TEAM' && (
          <CatalogAndTeamTab onRefreshAll={loadAll} userRole={me.role} team={can(me, 'manage_team')} catalog={can(me, 'manage_catalog')} />
        )}
        {tab === 'TABLES' && <TablesAndCouriersTab />}
        {tab === 'MARKETING' && <MarketingCrmTab />}
        {tab === 'FINANCE' && <FinanceDreTab />}
        {tab === 'AUDIT' && <AuditLogTab />}
        {tab === 'DOWNLOADS' && <DownloadsTab slug={me.tenantSlug} />}

        {tab === 'INVENTORY' && (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
                  CMV & Margem Bruta por Produto
                </h2>
                <button
                  onClick={() => setTab('MARGINS')}
                  className="text-xs font-bold text-orange-400 hover:underline"
                >
                  Abrir Calculadora Completa →
                </button>
              </div>
              <div className="space-y-2">
                {cmv.map((row) => (
                  <div
                    key={row.productId}
                    className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-bold text-white">{row.productName}</p>
                      <p className="text-xs text-zinc-400">
                        Venda {formatBRL(row.priceCents)} · Custo {formatBRL(row.cmvCents)} (CMV{' '}
                        {row.cmvPercent}%)
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                        row.lowMarginAlert
                          ? 'bg-red-500/20 text-red-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {row.lowMarginAlert && <AlertTriangle className="h-3.5 w-3.5" />}
                      Margem {row.marginPercent}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
              <h2 className="mb-1 text-sm font-bold uppercase tracking-wider text-zinc-400">
                Saldo & Custo de Insumos (Recalcula Margem em Cascata)
              </h2>
              <p className="mb-4 text-xs text-zinc-500">
                Altere o custo unitário (R$) de um insumo para recalcular automaticamente o CMV de
                todos os lanches.
              </p>
              <div className="space-y-2">
                {ingredients.map((ing) => (
                  <div
                    key={ing.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-bold text-white">{ing.name}</p>
                      <p className="text-xs text-zinc-400">
                        Saldo:{' '}
                        <strong className={ing.isLowStock ? 'text-red-400' : 'text-zinc-200'}>
                          {ing.stockQty} {ing.unit}
                        </strong>{' '}
                        (mín. {ing.minStockQty} {ing.unit})
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-zinc-500">R$/{ing.unit}</span>
                      <input
                        value={editingCostCents[ing.id] ?? ''}
                        onChange={(e) =>
                          setEditingCostCents((prev) => ({ ...prev, [ing.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void updateIngredientCost(ing.id);
                          }
                        }}
                        className="w-20 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-right text-xs font-bold text-white"
                      />
                      <button
                        onClick={() => updateIngredientCost(ing.id)}
                        title="Atualizar custo e recalcular CMV (ou pressione Enter)"
                        className={`rounded-lg p-1.5 transition ${
                          savedIngredientId === ing.id
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-800 text-emerald-400 hover:bg-emerald-600 hover:text-white'
                        }`}
                      >
                        {savedIngredientId === ing.id ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'CASH' && (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
                Auditoria de Fechamento Cego
              </h2>
              <button
                onClick={exportCashCsv}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500"
              >
                <Download className="h-4 w-4" /> Exportar CSV (Contador)
              </button>
            </div>
            {cashHistory.length === 0 ? (
              <p className="py-8 text-center text-sm text-zinc-500">
                Nenhum turno de caixa registrado ainda. Abra e feche um turno pelo App Desktop PDV.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-800 text-zinc-400">
                    <tr>
                      <th className="py-2">Operador</th>
                      <th className="py-2">Abertura</th>
                      <th className="py-2">Troco Inicial</th>
                      <th className="py-2">Contado (Cego)</th>
                      <th className="py-2">Esperado</th>
                      <th className="py-2">Diferença</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {cashHistory.map((r) => (
                      <tr key={r.id}>
                        <td className="py-3 font-semibold text-white">{r.openedBy.name}</td>
                        <td className="py-3 text-zinc-400">
                          {new Date(r.openedAt).toLocaleString('pt-BR')}
                        </td>
                        <td className="py-3">{formatBRL(r.openingCents)}</td>
                        <td className="py-3">
                          {r.closingCents !== null ? formatBRL(r.closingCents) : 'Aberto'}
                        </td>
                        <td className="py-3">
                          {r.expectedCents !== null ? formatBRL(r.expectedCents) : '—'}
                        </td>
                        <td
                          className={`py-3 font-bold ${
                            r.differenceCents === null
                              ? 'text-zinc-500'
                              : r.differenceCents === 0
                                ? 'text-emerald-400'
                                : 'text-red-400'
                          }`}
                        >
                          {r.differenceCents !== null ? formatBRL(r.differenceCents) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default function AdminDashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-400">
          Carregando painel...
        </div>
      }
    >
      <AdminDashboardContent />
    </Suspense>
  );
}
