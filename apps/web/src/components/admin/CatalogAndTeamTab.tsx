'use client';
import { FoodArt } from '@/components/FoodArt';

import { useCallback, useEffect, useState } from 'react';
import { formatBRL, USER_ROLE_LABELS, type UserRole } from '@food-saas/shared';
import { Plus, Power, Save, Search, ShieldOff, Store, UserPlus, Users } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { RolePermissionsPanel } from './RolePermissionsPanel';

interface StaffRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  hasManagerPin: boolean;
}

interface TenantSettings {
  name: string;
  phone: string | null;
  isOpen: boolean;
  minOrderCents: number;
  freeDeliveryMinCents: number | null;
  cashbackPercent: number;
  autoPauseOutOfStock: boolean;
  maxCashierDiscountPct: number;
}

interface CategoryItem {
  id: string;
  name: string;
  station: string;
  products: Array<{
    id: string;
    name: string;
    priceCents: number;
    isAvailable: boolean;
    isCombo?: boolean;
    allowHalfAndHalf?: boolean;
  }>;
}

export function CatalogAndTeamTab({
  onRefreshAll,
  userRole, team, catalog,
}: {
  onRefreshAll: () => Promise<void>;
  userRole: UserRole;
  team: boolean;
  catalog: boolean;
}) {
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  // Form Produto rápido
  const [prodName, setProdName] = useState('');
  const [prodPriceReais, setProdPriceReais] = useState('29,90');
  const [prodCatId, setProdCatId] = useState('');
  const [prodIsCombo, setProdIsCombo] = useState(false);
  const [prodHalfHalf, setProdHalfHalf] = useState(false);
  const [prodSearch, setProdSearch] = useState('');

  // Form Funcionário
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPass, setStaffPass] = useState('');
  const [staffRole, setStaffRole] = useState<'MANAGER' | 'CASHIER' | 'KITCHEN' | 'COURIER'>('CASHIER');
  const [staffPin, setStaffPin] = useState('');

  const load = useCallback(async () => {
    const [setRes, staffRes, catRes] = await Promise.all([
      team ? apiFetch<TenantSettings>('/api/v1/tenants/settings', { auth: true }) : null,
      team ? apiFetch<StaffRow[]>('/api/v1/team/users', { auth: true }) : [],
      catalog ? apiFetch<{ categories: CategoryItem[] }>('/api/v1/catalog', { auth: true }) : {categories: []},
    ]);
    setSettings(setRes);
    setStaff(staffRes);
    setCategories(catRes.categories);
    if (!prodCatId && catRes.categories[0]) setProdCatId(catRes.categories[0].id);
  }, [prodCatId, team, catalog]);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  const saveSettings = async (override?: TenantSettings) => {
    const payload = override ?? settings;
    if (!payload) return;
    await apiFetch('/api/v1/tenants/settings', {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(payload),
    });
    setMsg('Configurações da loja atualizadas!');
    setTimeout(() => setMsg(null), 2500);
  };

  const toggleStoreOpenNow = async () => {
    if (!settings) return;
    const next = { ...settings, isOpen: !settings.isOpen };
    setSettings(next);
    try {
      await saveSettings(next);
    } catch {
      setSettings(settings);
    }
  };

  const createProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceCents = Math.round(Number(prodPriceReais.replace(',', '.')) * 100);
    if (!prodCatId || !prodName.trim() || !priceCents) return;
    await apiFetch('/api/v1/catalog/products', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({
        categoryId: prodCatId,
        name: prodName.trim(),
        priceCents,
        isCombo: prodIsCombo,
        allowHalfAndHalf: prodHalfHalf,
      }),
    });
    setProdName('');
    await load();
    void onRefreshAll();
  };

  const toggleProductAvailability = async (productId: string, current: boolean) => {
    // Atualização otimista instantânea em 1 clique
    setCategories((prev) =>
      prev.map((c) => ({
        ...c,
        products: c.products.map((p) => (p.id === productId ? { ...p, isAvailable: !current } : p)),
      }))
    );
    try {
      await apiFetch(`/api/v1/catalog/products/${productId}`, {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ isAvailable: !current }),
      });
    } catch (err) {
      await load();
      alert(err instanceof Error ? err.message : 'Erro ao atualizar produto');
    }
  };

  const createStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/team/users', {
        method: 'POST',
        auth: true,
        body: JSON.stringify({
          name: staffName,
          email: staffEmail,
          password: staffPass,
          role: staffRole,
          managerPin: staffPin.trim() || undefined,
        }),
      });
      setStaffName('');
      setStaffEmail('');
      setStaffPass('');
      setStaffPin('');
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao criar funcionário');
    }
  };

  const changeRole = async (id: string, role: string) => {
    const prev = staff;
    setStaff((list) => list.map((u) => (u.id === id ? { ...u, role: role as UserRole } : u)));
    try {
      await apiFetch('/api/v1/team/users/' + id, {
        method: 'PATCH', auth: true, body: JSON.stringify({ role }),
      });
      setMsg('Perfil atualizado. A pessoa verá as novas áreas ao reabrir o app.');
      setTimeout(() => setMsg(null), 2500);
    } catch (err) {
      setStaff(prev);
      alert(err instanceof Error ? err.message : 'Não foi possível trocar o perfil');
    }
  };

  const toggleStaffActive = async (userId: string, isActive: boolean) => {
    const prev = staff;
    setStaff((list) => list.map((u) => (u.id === userId ? { ...u, isActive: !isActive } : u)));
    try {
      await apiFetch(`/api/v1/team/users/${userId}`, {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ isActive: !isActive }),
      });
    } catch (err) {
      setStaff(prev);
      alert(err instanceof Error ? err.message : 'Erro ao alterar status');
    }
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs font-bold text-emerald-300">
          {msg}
        </div>
      )}

      {/* Configurações Operacionais da Loja */}
      {settings && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
              <Store className="h-4 w-4 text-orange-400" /> Operação da Loja, Cashback & Regras
            </h2>
            <button
              onClick={toggleStoreOpenNow}
              title="Salva imediatamente em 1 clique"
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black transition ${
                settings.isOpen
                  ? 'bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30'
                  : 'bg-red-600/20 text-red-300 hover:bg-red-600/30'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              {settings.isOpen ? 'Loja Aberta (Recebendo Pedidos)' : 'Loja Fechada'}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Cashback Padrão (%)</label>
              <input
                type="number"
                min={0}
                max={25}
                value={settings.cashbackPercent}
                onChange={(e) =>
                  setSettings({ ...settings, cashbackPercent: Number(e.target.value) || 0 })
                }
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm font-bold text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Pedido Mínimo (centavos)</label>
              <input
                type="number"
                value={settings.minOrderCents}
                onChange={(e) =>
                  setSettings({ ...settings, minOrderCents: Number(e.target.value) || 0 })
                }
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm font-bold text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                Frete Grátis acima de (centavos)
              </label>
              <input
                type="number"
                value={settings.freeDeliveryMinCents ?? ''}
                placeholder="Ex.: 8000 (R$ 80)"
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    freeDeliveryMinCents: e.target.value ? Number(e.target.value) : null,
                  })
                }
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm font-bold text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                Teto Desconto Caixa sem PIN (%)
              </label>
              <input
                type="number"
                min={0}
                max={50}
                value={settings.maxCashierDiscountPct}
                onChange={(e) =>
                  setSettings({ ...settings, maxCashierDiscountPct: Number(e.target.value) || 0 })
                }
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm font-bold text-white"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={settings.autoPauseOutOfStock}
                onChange={(e) =>
                  setSettings({ ...settings, autoPauseOutOfStock: e.target.checked })
                }
              />
              Pausar produtos automaticamente no cardápio quando algum insumo da ficha zerar
            </label>

            <button
              onClick={() => void saveSettings()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white hover:bg-emerald-500"
            >
              <Save className="h-3.5 w-3.5" /> Salvar Configurações
            </button>
          </div>
        </div>
      )}

      {/* Matriz de Permissões por Perfil (Gerente, Garçom, Cozinha, Motoboy, Cliente) */}
      {team && <RolePermissionsPanel userRole={userRole} />}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Cadastro Rápido & Pausa de Produtos */}
        {catalog && <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <h3 className="mb-3 text-sm font-black uppercase tracking-wider text-zinc-300">
            Cardápio — Novo Item & Pausa de 1 Clique
          </h3>
          <form onSubmit={createProduct} className="mb-4 space-y-2 rounded-xl bg-zinc-950/70 p-3">
            <div className="grid grid-cols-3 gap-2">
              <input
                required
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                placeholder="Nome do produto"
                className="col-span-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
              />
              <input
                required
                value={prodPriceReais}
                onChange={(e) => setProdPriceReais(e.target.value)}
                placeholder="Preço R$"
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={prodCatId}
                onChange={(e) => setProdCatId(e.target.value)}
                className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.station})
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-[11px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={prodIsCombo}
                  onChange={(e) => setProdIsCombo(e.target.checked)}
                />
                Combo
              </label>
              <label className="flex items-center gap-1 text-[11px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={prodHalfHalf}
                  onChange={(e) => setProdHalfHalf(e.target.checked)}
                />
                Meio a Meio
              </label>
              <button className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3 py-2 text-xs font-bold text-white">
                <Plus className="h-3.5 w-3.5" /> Criar
              </button>
            </div>
          </form>

          <div className="relative mb-2.5">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
            <input
              value={prodSearch}
              onChange={(e) => setProdSearch(e.target.value)}
              placeholder="Filtrar produto para pausar/ativar..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            />
          </div>

          <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
            {categories.flatMap((c) =>
              c.products
                .filter(
                  (p) =>
                    !prodSearch.trim() ||
                    p.name.toLowerCase().includes(prodSearch.trim().toLowerCase()) ||
                    c.name.toLowerCase().includes(prodSearch.trim().toLowerCase())
                )
                .map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs"
                >
                  <FoodArt product={p} className="mr-2 size-11 shrink-0 rounded-lg"/>
                  <div className="min-w-0 flex-1 break-words">
                    <p className="font-bold text-white">{p.name}</p>
                    <p className="text-[11px] text-zinc-500">
                      {c.name} · {formatBRL(p.priceCents)}
                    </p>
                  </div>
                  <button
                    onClick={() => toggleProductAvailability(p.id, p.isAvailable)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                      p.isAvailable
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-red-500/20 text-red-300'
                    }`}
                  >
                    {p.isAvailable ? 'Ativo' : 'Pausado'}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>}

        {/* Equipe & Controle de Acesso (Revogação Imediata) */}
        {team && <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-black uppercase tracking-wider text-zinc-300">
            <Users className="h-4 w-4 text-sky-400" /> Equipe e perfis de acesso
          </h3>

          <form onSubmit={createStaff} className="mb-4 space-y-2 rounded-xl bg-zinc-950/70 p-3">
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="Nome do funcionário"
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
              />
              <input
                required
                type="email"
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="email@loja.com"
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-4 gap-2">
              <input
                required
                minLength={6}
                type="password"
                value={staffPass}
                onChange={(e) => setStaffPass(e.target.value)}
                placeholder="Senha"
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              />
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as typeof staffRole)}
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-2 text-xs text-white"
              >
                <option value="CASHIER">Caixa</option>
                <option value="KITCHEN">Cozinha</option>
                <option value="MANAGER">Gerente</option>
                <option value="COURIER">Motoboy</option>
              </select>
              <input
                value={staffPin}
                onChange={(e) => setStaffPin(e.target.value)}
                placeholder="PIN (opt)"
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              />
              <button className="inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600 px-2 py-2 text-xs font-bold text-white">
                <UserPlus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {staff.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2.5 text-xs"
              >
                <div>
                  <p className="font-bold text-white">
                    {u.name}{' '}
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                      {USER_ROLE_LABELS[u.role]}
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    {u.email} {u.hasManagerPin ? '· PIN ativo' : ''}
                  </p>
                </div>
                {userRole === 'OWNER' && u.role !== 'OWNER' && (
                  <select aria-label={'Perfil de ' + u.name} value={u.role}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 p-2 text-sm text-white"
                    onChange={e => changeRole(u.id, e.target.value)}>
                    {Object.entries(USER_ROLE_LABELS).filter(([key]) => key !== 'OWNER').map(([key,label]) =>
                      <option key={key} value={key}>{label}</option>)}
                  </select>
                )}
                {u.role !== 'OWNER' && (
                  <button
                    onClick={() => toggleStaffActive(u.id, u.isActive)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                      u.isActive
                        ? 'bg-emerald-500/20 text-emerald-300 hover:bg-red-500/20 hover:text-red-300'
                        : 'bg-red-500/20 text-red-300'
                    }`}
                  >
                    <ShieldOff className="h-3 w-3" />
                    {u.isActive ? 'Ativo (Revogar)' : 'Desativado'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>}
      </div>
    </div>
  );
}
