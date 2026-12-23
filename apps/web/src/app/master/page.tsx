'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatBRL } from '@food-saas/shared';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  DollarSign,
  ExternalLink,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  Sliders,
  X,
  XCircle,
} from 'lucide-react';
import { API_URL } from '@/lib/api';

interface OverviewData {
  kpis: {
    totalTenants: number;
    activeCount: number;
    trialingCount: number;
    pastDueCount: number;
    suspendedCount: number;
    openStoresCount: number;
    mrrCents: number;
    paidInvoicesCents: number;
    pendingInvoicesCents: number;
    overdueInvoicesCount: number;
    totalPlatformOrders: number;
    platformGmvCents: number;
  };
  systemHealth: {
    status: string;
    dbLatencyMs: number;
    uptimeSeconds: number;
    memoryMb: number;
    pixProvider: string;
    environment: string;
  };
  catalogFlags: Array<{
    key: string;
    name: string;
    description: string | null;
    isAddon: boolean;
  }>;
}

interface MasterTenantRow {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  isActive: boolean;
  isOpen: boolean;
  maxCashierDiscountPct: number;
  autoPauseOutOfStock: boolean;
  cashbackPercent: number;
  minOrderCents: number;
  createdAt: string;
  owner: { id: string; name: string; email: string } | null;
  counts: { users: number; orders: number; products: number };
  gmvCents: number;
  subscription: {
    id: string;
    status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'EXPIRED';
    billingCycle: 'MONTHLY' | 'YEARLY';
    planCode: 'ESSENCIAL' | 'PRO' | 'ENTERPRISE';
    planName: string;
    priceMonthlyCents: number;
    currentPeriodEnd: string;
    graceUntil: string | null;
  } | null;
  lastInvoice: {
    id: string;
    amountCents: number;
    status: string;
    dueDate: string;
    paidAt: string | null;
  } | null;
  entitlements: {
    isWriteBlocked: boolean;
    features: Record<string, { key: string; enabled: boolean; source: string }>;
  };
}

interface MasterInvoiceRow {
  id: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  tenantActive: boolean;
  planCode: string;
  planName: string;
  amountCents: number;
  status: 'DRAFT' | 'PENDING' | 'PAID' | 'FAILED' | 'VOID';
  dueDate: string;
  paidAt: string | null;
  pixCopyPaste: string | null;
  createdAt: string;
}

const SUB_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: 'Em Dia (Ativo)', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' },
  TRIALING: { label: 'Período Teste', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/30' },
  PAST_DUE: { label: 'Inadimplente', cls: 'bg-red-500/20 text-red-300 border-red-500/30' },
  CANCELED: { label: 'Cancelado', cls: 'bg-zinc-700/40 text-zinc-400 border-zinc-700' },
  EXPIRED: { label: 'Expirado', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
};

async function masterFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: `Erro HTTP ${res.status}` }));
    throw new Error(err.message ?? `Erro HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export default function MasterControlPanelPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [masterKey, setMasterKey] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [tab, setTab] = useState<'CLIENTS' | 'BILLING'>('CLIENTS');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [tenants, setTenants] = useState<MasterTenantRow[]>([]);
  const [invoices, setInvoices] = useState<MasterInvoiceRow[]>([]);
  const [invoiceFilter, setInvoiceFilter] = useState<'ALL' | 'PAID' | 'PENDING' | 'FAILED'>('ALL');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modal de Integração de Novo Cliente
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newStore, setNewStore] = useState({
    storeName: '',
    slug: '',
    ownerName: '',
    ownerEmail: '',
    ownerPassword: '',
    phone: '',
    planCode: 'PRO' as 'ESSENCIAL' | 'PRO' | 'ENTERPRISE',
    billingCycle: 'MONTHLY' as 'MONTHLY' | 'YEARLY',
    initialStatus: 'ACTIVE' as 'ACTIVE' | 'TRIALING',
  });

  // Modal de Configuração & Acessos do Cliente Selecionado
  const [selectedTenant, setSelectedTenant] = useState<MasterTenantRow | null>(null);

  const notify = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 4000);
  };

  const loadAll = useCallback(async () => {
    const [ov, tList, invList] = await Promise.all([
      masterFetch<OverviewData>('/api/v1/master/overview'),
      masterFetch<MasterTenantRow[]>('/api/v1/master/tenants'),
      masterFetch<MasterInvoiceRow[]>('/api/v1/master/invoices'),
    ]);
    setOverview(ov);
    setTenants(tList);
    setInvoices(invList);
    setSelectedTenant((prev) => (prev ? tList.find((x) => x.id === prev.id) ?? null : null));
  }, []);

  useEffect(() => {
    masterFetch('/api/v1/master/me')
      .then(() => {
        setAuthed(true);
        return loadAll();
      })
      .catch(() => setAuthed(false));
  }, [loadAll]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoggingIn(true);
    try {
      await masterFetch('/api/v1/master/login', {
        method: 'POST',
        body: JSON.stringify({ masterKey }),
      });
      setAuthed(true);
      setMasterKey('');
      await loadAll();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Chave inválida');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await masterFetch('/api/v1/master/logout', { method: 'POST' });
    setAuthed(false);
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await masterFetch('/api/v1/master/tenants', {
        method: 'POST',
        body: JSON.stringify(newStore),
      });
      setShowCreateModal(false);
      setNewStore({
        storeName: '',
        slug: '',
        ownerName: '',
        ownerEmail: '',
        ownerPassword: '',
        phone: '',
        planCode: 'PRO',
        billingCycle: 'MONTHLY',
        initialStatus: 'ACTIVE',
      });
      await loadAll();
      notify('Novo sistema/cliente integrado com sucesso!');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao integrar cliente');
    }
  };

  const updateTenant = async (tenantId: string, payload: Record<string, unknown>, msg: string) => {
    try {
      await masterFetch(`/api/v1/master/tenants/${tenantId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await loadAll();
      notify(msg);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao atualizar cliente');
    }
  };

  const toggleTenantFeature = async (tenantId: string, featureKey: string, current: boolean) => {
    try {
      await masterFetch(`/api/v1/master/tenants/${tenantId}/features`, {
        method: 'POST',
        body: JSON.stringify({ featureKey, enabledBool: !current, reason: 'MASTER_PANEL' }),
      });
      await loadAll();
      notify(`Módulo ${featureKey} ${!current ? 'liberado' : 'bloqueado'} para o cliente.`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao alterar módulo');
    }
  };

  const generateInvoice = async (tenantId: string) => {
    try {
      await masterFetch(`/api/v1/master/tenants/${tenantId}/invoices`, {
        method: 'POST',
        body: JSON.stringify({ dueDays: 5 }),
      });
      await loadAll();
      notify('Nova cobrança Pix gerada para o cliente!');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao gerar fatura');
    }
  };

  const updateInvoice = async (
    invoiceId: string,
    status: 'PAID' | 'FAILED' | 'VOID',
    markTenantPastDue = false
  ) => {
    try {
      await masterFetch(`/api/v1/master/invoices/${invoiceId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, markTenantPastDue }),
      });
      await loadAll();
      notify(
        status === 'PAID'
          ? 'Pagamento confirmado! Assinatura ativada automaticamente.'
          : 'Status da fatura atualizado.'
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao atualizar fatura');
    }
  };

  if (authed === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-400">
        Verificando acesso Master...
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-6">
        <div className="w-full max-w-md rounded-3xl border border-indigo-500/30 bg-zinc-900/90 p-8 shadow-2xl shadow-indigo-950/40">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg shadow-indigo-600/30">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-indigo-400">
                Acesso Restrito · Plataforma Geral
              </span>
              <h1 className="text-xl font-black text-white">Painel Master SaaS</h1>
            </div>
          </div>

          <p className="mb-5 text-xs leading-relaxed text-zinc-400">
            Controle centralizado de todos os sistemas de restaurantes, faturamento, adimplência,
            integrações de novos clientes e liberação de módulos.
          </p>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-zinc-300">
                <KeyRound className="h-3.5 w-3.5 text-indigo-400" /> Chave de Administrador Master
              </label>
              <input
                type="password"
                required
                value={masterKey}
                onChange={(e) => setMasterKey(e.target.value)}
                placeholder="Digite a PLATFORM_ADMIN_KEY"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-3 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {loginError && (
              <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
                {loginError}
              </p>
            )}

            <button
              disabled={loggingIn}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-sm font-black text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Lock className="h-4 w-4" />
              {loggingIn ? 'Validando chave...' : 'Entrar no Gerenciador Geral'}
            </button>
          </form>

          {process.env.NODE_ENV !== 'production' && (
            <div className="mt-5 border-t border-zinc-800 pt-4 text-center">
              <button
                type="button"
                onClick={() => setMasterKey('master-dev-2026')}
                className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-[11px] font-bold text-indigo-300 hover:bg-indigo-500/20"
              >
                Preencher Chave Dev (ambiente local)
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const filteredTenants = tenants.filter((t) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      t.name.toLowerCase().includes(q) ||
      t.slug.toLowerCase().includes(q) ||
      t.owner?.email.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (statusFilter === 'ALL') return true;
    if (statusFilter === 'SUSPENDED') return !t.isActive;
    return t.subscription?.status === statusFilter;
  });

  const filteredInvoices = invoices.filter((inv) => {
    if (invoiceFilter === 'ALL') return true;
    return inv.status === invoiceFilter;
  });

  const k = overview?.kpis;
  const h = overview?.systemHealth;

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-zinc-950 pb-24 text-zinc-100">
      {/* Top Bar Exclusiva do Master */}
      <header className="sticky top-0 z-30 border-b border-indigo-500/20 bg-zinc-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/25">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-black tracking-tight text-white sm:text-base">
                Gerenciador Geral — Painel Master
              </h1>
              <p className="truncate text-[11px] text-zinc-400 sm:text-xs">
                Clientes, pagamentos, integrações e saúde dos sistemas
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowCreateModal(true)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-indigo-500 sm:flex-none"
            >
              <Plus className="h-4 w-4 shrink-0" /> Integrar Cliente
            </button>
            <button
              onClick={loadAll}
              className="shrink-0 rounded-xl border border-zinc-800 p-2 text-zinc-300 hover:border-indigo-500 hover:text-white"
              title="Atualizar dados"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              onClick={handleLogout}
              className="shrink-0 rounded-xl border border-zinc-800 p-2 text-zinc-300 hover:border-red-500 hover:text-red-400"
              title="Sair do Painel Master"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {feedback && (
          <div className="flex items-center justify-between rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs font-bold text-emerald-200">
            <span>{feedback}</span>
            <button onClick={() => setFeedback(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* KPIs Globais da Plataforma + Saúde dos Sistemas */}
        {k && h && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-2xl border border-indigo-500/30 bg-zinc-900/70 p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>MRR (Receita Mensal)</span>
                <DollarSign className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-2 text-2xl font-black text-emerald-400">{formatBRL(k.mrrCents)}</p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Recebido: {formatBRL(k.paidInvoicesCents)}
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Sistemas / Clientes</span>
                <Building2 className="h-4 w-4 text-indigo-400" />
              </div>
              <p className="mt-2 text-2xl font-black text-white">{k.totalTenants}</p>
              <p className="mt-1 text-[11px] text-zinc-500">
                {k.activeCount} pagos · {k.trialingCount} teste · {k.openStoresCount} abertos agora
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Inadimplência / A Receber</span>
                <AlertTriangle
                  className={`h-4 w-4 ${k.pastDueCount > 0 ? 'text-red-400' : 'text-zinc-500'}`}
                />
              </div>
              <p
                className={`mt-2 text-2xl font-black ${
                  k.pastDueCount > 0 || k.pendingInvoicesCents > 0
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                {formatBRL(k.pendingInvoicesCents)}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                {k.pastDueCount} inadimplentes · {k.suspendedCount} suspensos
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Volume Transacionado (GMV)</span>
                <Activity className="h-4 w-4 text-sky-400" />
              </div>
              <p className="mt-2 text-2xl font-black text-sky-400">
                {formatBRL(k.platformGmvCents)}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                {k.totalPlatformOrders} pedidos em toda a rede
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-500/30 bg-zinc-900/70 p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Saúde dos Sistemas</span>
                <Server className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-2 flex items-center gap-2 text-lg font-black text-emerald-400">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400" />
                ONLINE
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                DB {h.dbLatencyMs}ms · RAM {h.memoryMb}MB · {h.pixProvider}
              </p>
            </div>
          </div>
        )}

        {/* Navegação do Master */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
          <div className="flex gap-2">
            <button
              onClick={() => setTab('CLIENTS')}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold ${
                tab === 'CLIENTS'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-zinc-900 text-zinc-400 hover:text-white'
              }`}
            >
              <Building2 className="h-4 w-4" /> Sistemas & Integrações ({tenants.length})
            </button>
            <button
              onClick={() => setTab('BILLING')}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold ${
                tab === 'BILLING'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-zinc-900 text-zinc-400 hover:text-white'
              }`}
            >
              <CreditCard className="h-4 w-4" /> Quem Pagou / Quem Não Pagou ({invoices.length})
            </button>
          </div>
        </div>

        {/* ABA 1: SISTEMAS INTEGRADOS & CONTROLE DE ACESSOS */}
        {tab === 'CLIENTS' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por nome do restaurante, slug ou e-mail do dono..."
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2 pl-9 pr-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'ALL', label: 'Todos' },
                  { id: 'ACTIVE', label: 'Pagos' },
                  { id: 'TRIALING', label: 'Em Teste' },
                  { id: 'PAST_DUE', label: 'Inadimplentes' },
                  { id: 'SUSPENDED', label: 'Suspensos' },
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setStatusFilter(f.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                      statusFilter === f.id
                        ? 'bg-indigo-600 text-white'
                        : 'border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4">
              {filteredTenants.map((t) => {
                const subBadge =
                  SUB_STATUS_BADGE[t.subscription?.status ?? 'CANCELED'] ??
                  SUB_STATUS_BADGE.CANCELED;
                return (
                  <div
                    key={t.id}
                    className={`rounded-2xl border p-5 transition ${
                      !t.isActive
                        ? 'border-red-500/30 bg-red-950/10'
                        : t.subscription?.status === 'PAST_DUE'
                          ? 'border-amber-500/30 bg-zinc-900/70'
                          : 'border-zinc-800 bg-zinc-900/70'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-black text-white">{t.name}</h3>
                          <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                            /{t.slug}
                          </span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${subBadge.cls}`}
                          >
                            {subBadge.label}
                          </span>
                          {!t.isActive && (
                            <span className="rounded-full bg-red-600 px-2.5 py-0.5 text-[10px] font-black text-white">
                              SISTEMA SUSPENSO
                            </span>
                          )}
                          {t.entitlements.isWriteBlocked && (
                            <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
                              PDV BLOQUEADO
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 text-xs text-zinc-400">
                          Dono: <strong className="text-zinc-200">{t.owner?.name ?? '—'}</strong> (
                          {t.owner?.email ?? '—'}) · Plano:{' '}
                          <strong className="text-indigo-300">
                            {t.subscription?.planName ?? 'Sem plano'}
                          </strong>{' '}
                          ({t.subscription ? formatBRL(t.subscription.priceMonthlyCents) : 'R$ 0'}/mês)
                        </p>
                        <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-zinc-400">
                          <span>Pedidos: <strong className="text-white">{t.counts.orders}</strong></span>
                          <span>GMV: <strong className="text-emerald-400">{formatBRL(t.gmvCents)}</strong></span>
                          <span>Equipe: <strong className="text-white">{t.counts.users}</strong></span>
                          <span>Produtos: <strong className="text-white">{t.counts.products}</strong></span>
                          {t.subscription && (
                            <span>
                              Vencimento:{' '}
                              <strong className="text-zinc-200">
                                {new Date(t.subscription.currentPeriodEnd).toLocaleDateString('pt-BR')}
                              </strong>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`/${t.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 px-3 py-1.5 text-xs font-bold text-zinc-300 hover:border-indigo-500 hover:text-white"
                        >
                          Cardápio <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        <button
                          onClick={() => generateInvoice(t.id)}
                          className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <CreditCard className="h-3.5 w-3.5" /> Gerar Cobrança
                        </button>
                        <button
                          onClick={() => setSelectedTenant(t)}
                          className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-indigo-500"
                        >
                          <Settings2 className="h-3.5 w-3.5" /> Configurar & Acessos
                        </button>
                        <button
                          onClick={() =>
                            updateTenant(
                              t.id,
                              { isActive: !t.isActive },
                              !t.isActive
                                ? `Sistema de ${t.name} reativado!`
                                : `Sistema de ${t.name} suspenso!`
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold ${
                            t.isActive
                              ? 'border border-red-500/40 text-red-300 hover:bg-red-500/15'
                              : 'bg-emerald-600 text-white hover:bg-emerald-500'
                          }`}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {t.isActive ? 'Suspender' : 'Reativar'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ABA 2: QUEM PAGOU / QUEM NÃO PAGOU (FATURAS SAAS) */}
        {tab === 'BILLING' && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'ALL', label: 'Todas as Faturas' },
                  { id: 'PAID', label: 'Pagas (Em dia)' },
                  { id: 'PENDING', label: 'Pendentes (Aguardando)' },
                  { id: 'FAILED', label: 'Inadimplentes / Falhas' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setInvoiceFilter(f.id)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold ${
                    invoiceFilter === f.id
                      ? 'bg-indigo-600 text-white'
                      : 'border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-900/60">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-800 bg-zinc-950/60 text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">Cliente / Sistema</th>
                    <th className="px-4 py-3">Plano</th>
                    <th className="px-4 py-3">Valor</th>
                    <th className="px-4 py-3">Vencimento</th>
                    <th className="px-4 py-3">Situação</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                        Nenhuma fatura encontrada para este filtro. Gere uma cobrança na aba
                        &quot;Sistemas & Integrações&quot;.
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.map((inv) => {
                      const isOverdue =
                        inv.status === 'PENDING' && new Date(inv.dueDate).getTime() < Date.now();
                      return (
                        <tr key={inv.id} className="hover:bg-zinc-900/80">
                          <td className="px-4 py-3">
                            <p className="font-bold text-white">{inv.tenantName}</p>
                            <p className="text-[11px] text-zinc-500">/{inv.tenantSlug}</p>
                          </td>
                          <td className="px-4 py-3 text-zinc-300">{inv.planName}</td>
                          <td className="px-4 py-3 font-black text-white">
                            {formatBRL(inv.amountCents)}
                          </td>
                          <td className="px-4 py-3 text-zinc-400">
                            {new Date(inv.dueDate).toLocaleDateString('pt-BR')}
                            {inv.paidAt && (
                              <span className="block text-[10px] text-emerald-400">
                                Pago em {new Date(inv.paidAt).toLocaleDateString('pt-BR')}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {inv.status === 'PAID' ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-black text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" /> PAGO
                              </span>
                            ) : inv.status === 'FAILED' || isOverdue ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 px-2.5 py-0.5 text-[10px] font-black text-red-300">
                                <XCircle className="h-3 w-3" /> NÃO PAGO / ATRASADO
                              </span>
                            ) : inv.status === 'VOID' ? (
                              <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-[10px] font-bold text-zinc-400">
                                CANCELADA
                              </span>
                            ) : (
                              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-black text-amber-300">
                                PENDENTE
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex gap-1.5">
                              {inv.status !== 'PAID' && (
                                <button
                                  onClick={() => updateInvoice(inv.id, 'PAID')}
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                                >
                                  Confirmar Pago
                                </button>
                              )}
                              {inv.status !== 'FAILED' && inv.status !== 'PAID' && (
                                <button
                                  onClick={() => updateInvoice(inv.id, 'FAILED', true)}
                                  className="rounded-lg border border-red-500/40 px-2.5 py-1 text-[11px] font-bold text-red-300 hover:bg-red-500/15"
                                >
                                  Bloquear Inadimplente
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>

      {/* MODAL: INTEGRAR NOVO CLIENTE */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl border border-zinc-800 bg-zinc-900 p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-black text-white">Integrar Novo Sistema / Cliente</h2>
              <button onClick={() => setShowCreateModal(false)} className="text-zinc-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateTenant} className="space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-zinc-400">Nome do Restaurante</label>
                  <input
                    required
                    value={newStore.storeName}
                    onChange={(e) =>
                      setNewStore((s) => ({
                        ...s,
                        storeName: e.target.value,
                        slug: s.slug || e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
                      }))
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Slug da URL (ex.: burger-sul)</label>
                  <input
                    required
                    value={newStore.slug}
                    onChange={(e) => setNewStore((s) => ({ ...s, slug: e.target.value }))}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-white"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-zinc-400">Nome do Dono</label>
                  <input
                    required
                    value={newStore.ownerName}
                    onChange={(e) => setNewStore((s) => ({ ...s, ownerName: e.target.value }))}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">WhatsApp da Loja</label>
                  <input
                    value={newStore.phone}
                    onChange={(e) => setNewStore((s) => ({ ...s, phone: e.target.value }))}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-zinc-400">E-mail de Acesso do Dono</label>
                  <input
                    type="email"
                    required
                    value={newStore.ownerEmail}
                    onChange={(e) => setNewStore((s) => ({ ...s, ownerEmail: e.target.value }))}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Senha Inicial (mín. 6)</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newStore.ownerPassword}
                    onChange={(e) => setNewStore((s) => ({ ...s, ownerPassword: e.target.value }))}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-zinc-400">Plano</label>
                  <select
                    value={newStore.planCode}
                    onChange={(e) =>
                      setNewStore((s) => ({
                        ...s,
                        planCode: e.target.value as 'ESSENCIAL' | 'PRO' | 'ENTERPRISE',
                      }))
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  >
                    <option value="ESSENCIAL">Essencial (R$ 129)</option>
                    <option value="PRO">Pro (R$ 249)</option>
                    <option value="ENTERPRISE">Enterprise (R$ 499)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Ciclo</label>
                  <select
                    value={newStore.billingCycle}
                    onChange={(e) =>
                      setNewStore((s) => ({
                        ...s,
                        billingCycle: e.target.value as 'MONTHLY' | 'YEARLY',
                      }))
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  >
                    <option value="MONTHLY">Mensal</option>
                    <option value="YEARLY">Anual</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Status Inicial</label>
                  <select
                    value={newStore.initialStatus}
                    onChange={(e) =>
                      setNewStore((s) => ({
                        ...s,
                        initialStatus: e.target.value as 'ACTIVE' | 'TRIALING',
                      }))
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  >
                    <option value="ACTIVE">Pago (Ativo)</option>
                    <option value="TRIALING">Teste Grátis (14d)</option>
                  </select>
                </div>
              </div>
              <button
                type="submit"
                className="mt-2 w-full rounded-xl bg-indigo-600 py-3 text-xs font-black text-white hover:bg-indigo-500"
              >
                Criar & Integrar Sistema do Cliente
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CONFIGURAR ACESSOS, PLANO E MÓDULOS DE UM CLIENTE */}
      {selectedTenant && overview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-zinc-800 bg-zinc-900 p-6">
            <div className="mb-5 flex items-center justify-between border-b border-zinc-800 pb-4">
              <div>
                <span className="text-[10px] font-black uppercase text-indigo-400">
                  Controle Master do Cliente
                </span>
                <h2 className="text-lg font-black text-white">
                  {selectedTenant.name} <span className="text-zinc-500">/{selectedTenant.slug}</span>
                </h2>
              </div>
              <button onClick={() => setSelectedTenant(null)} className="text-zinc-400">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-6">
              {/* Plano & Situação Financeira */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                <h3 className="mb-3 flex items-center gap-2 text-xs font-black uppercase text-zinc-300">
                  <CreditCard className="h-4 w-4 text-indigo-400" /> Plano & Status de Pagamento
                </h3>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(['ESSENCIAL', 'PRO', 'ENTERPRISE'] as const).map((code) => {
                    const active = selectedTenant.subscription?.planCode === code;
                    return (
                      <button
                        key={code}
                        onClick={() =>
                          updateTenant(
                            selectedTenant.id,
                            { planCode: code },
                            `Plano alterado para ${code}!`
                          )
                        }
                        className={`rounded-xl border py-2.5 text-xs font-black ${
                          active
                            ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {code}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    onClick={() =>
                      updateTenant(
                        selectedTenant.id,
                        { subscriptionStatus: 'ACTIVE', isActive: true },
                        'Cliente marcado como EM DIA (acesso liberado)!'
                      )
                    }
                    className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    Marcar Pago / Em Dia
                  </button>
                  <button
                    onClick={() =>
                      updateTenant(
                        selectedTenant.id,
                        { subscriptionStatus: 'PAST_DUE', graceDays: 0 },
                        'Cliente marcado como INADIMPLENTE (PDV bloqueado)!'
                      )
                    }
                    className="rounded-xl bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-500"
                  >
                    Marcar Inadimplente (Bloquear PDV)
                  </button>
                  <button
                    onClick={() =>
                      updateTenant(
                        selectedTenant.id,
                        { subscriptionStatus: 'TRIALING', isActive: true },
                        'Cliente colocado em Período Teste!'
                      )
                    }
                    className="rounded-xl border border-sky-500/40 px-3 py-1.5 text-xs font-bold text-sky-300"
                  >
                    Colocar em Teste
                  </button>
                </div>
              </div>

              {/* Liberação de Módulos & Add-ons */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                <h3 className="mb-3 flex items-center gap-2 text-xs font-black uppercase text-zinc-300">
                  <Sliders className="h-4 w-4 text-indigo-400" /> Acessos a Módulos & Recursos
                </h3>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {overview.catalogFlags.map((flag) => {
                    const resolved = selectedTenant.entitlements.features[flag.key];
                    const enabled = resolved?.enabled ?? false;
                    return (
                      <div
                        key={flag.key}
                        className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900 p-3"
                      >
                        <div className="pr-2">
                          <p className="text-xs font-bold text-white">{flag.name}</p>
                          <p className="text-[10px] text-zinc-500">{flag.description}</p>
                        </div>
                        <button
                          onClick={() => toggleTenantFeature(selectedTenant.id, flag.key, enabled)}
                          className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-black ${
                            enabled
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {enabled ? 'Liberado' : 'Bloqueado'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Configurações Remotas da Loja */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                <h3 className="mb-3 text-xs font-black uppercase text-zinc-300">
                  Configurações Remotas da Unidade
                </h3>
                <div className="flex flex-wrap gap-3 text-xs">
                  <button
                    onClick={() =>
                      updateTenant(
                        selectedTenant.id,
                        { autoPauseOutOfStock: !selectedTenant.autoPauseOutOfStock },
                        'Configuração de pausa automática por estoque atualizada!'
                      )
                    }
                    className={`rounded-xl border px-3 py-2 font-bold ${
                      selectedTenant.autoPauseOutOfStock
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    Pausa Automática sem Estoque:{' '}
                    {selectedTenant.autoPauseOutOfStock ? 'LIGADA' : 'DESLIGADA'}
                  </button>
                  <button
                    onClick={() =>
                      updateTenant(
                        selectedTenant.id,
                        { isOpen: !selectedTenant.isOpen },
                        `Loja ${!selectedTenant.isOpen ? 'aberta' : 'fechada'} remotamente!`
                      )
                    }
                    className={`rounded-xl border px-3 py-2 font-bold ${
                      selectedTenant.isOpen
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    Status da Vitrine: {selectedTenant.isOpen ? 'ABERTA' : 'FECHADA'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
