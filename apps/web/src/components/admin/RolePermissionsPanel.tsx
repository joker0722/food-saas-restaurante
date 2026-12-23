'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_ROLE_PERMISSIONS,
  type ConfigurableRole,
  type PermissionKey,
  type PermissionMeta,
  type RolePermissionsMatrix,
  type UserRole,
} from '@food-saas/shared';
import {
  Briefcase,
  CheckCircle2,
  ChefHat,
  RotateCcw,
  Save,
  ShieldCheck,
  Truck,
  User,
  UtensilsCrossed,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface PermissionsResponse {
  matrix: RolePermissionsMatrix;
  catalog: PermissionMeta[];
}

const ROLE_TABS: Array<{
  role: ConfigurableRole;
  label: string;
  subtitle: string;
  icon: typeof Briefcase;
  scope: 'STAFF' | 'CUSTOMER';
  accent: string;
}> = [
  {
    role: 'MANAGER',
    label: 'Gerente',
    subtitle: 'Acesso administrativo e financeiro',
    icon: Briefcase,
    scope: 'STAFF',
    accent: 'border-orange-500 bg-orange-500/15 text-orange-200',
  },
  {
    role: 'CASHIER',
    label: 'Caixa / Garçom',
    subtitle: 'PDV, salão, mesas e pedidos extras',
    icon: UtensilsCrossed,
    scope: 'STAFF',
    accent: 'border-amber-500 bg-amber-500/15 text-amber-200',
  },
  {
    role: 'KITCHEN',
    label: 'Cozinha (KDS)',
    subtitle: 'Monitor de preparo e expedição',
    icon: ChefHat,
    scope: 'STAFF',
    accent: 'border-rose-500 bg-rose-500/15 text-rose-200',
  },
  {
    role: 'COURIER',
    label: 'Motoboy',
    subtitle: 'Rotas, GPS ao vivo e entregas',
    icon: Truck,
    scope: 'STAFF',
    accent: 'border-sky-500 bg-sky-500/15 text-sky-200',
  },
  {
    role: 'CUSTOMER',
    label: 'Cliente',
    subtitle: 'Cardápio, mesa sem login e Google',
    icon: User,
    scope: 'CUSTOMER',
    accent: 'border-emerald-500 bg-emerald-500/15 text-emerald-200',
  },
];

export function RolePermissionsPanel({ userRole }: { userRole?: UserRole }) {
  const [matrix, setMatrix] = useState<RolePermissionsMatrix | null>(null);
  const [catalog, setCatalog] = useState<PermissionMeta[]>([]);
  const [selectedRole, setSelectedRole] = useState<ConfigurableRole>('MANAGER');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canEdit = userRole === 'OWNER';

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<PermissionsResponse>('/api/v1/team/permissions', { auth: true });
      setMatrix(res.matrix);
      setCatalog(res.catalog);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar permissões');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const togglePerm = (key: PermissionKey) => {
    if (!canEdit || !matrix) return;
    setMatrix((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [selectedRole]: {
          ...prev[selectedRole],
          [key]: !prev[selectedRole][key],
        },
      };
    });
  };

  const resetRoleToDefault = () => {
    if (!canEdit || !matrix) return;
    setMatrix((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [selectedRole]: { ...DEFAULT_ROLE_PERMISSIONS[selectedRole] },
      };
    });
  };

  const saveMatrix = async () => {
    if (!canEdit || !matrix) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ saved: boolean; matrix: RolePermissionsMatrix }>(
        '/api/v1/team/permissions',
        {
          method: 'PUT',
          auth: true,
          body: JSON.stringify({ matrix }),
        }
      );
      setMatrix(res.matrix);
      setNotice('Permissões salvas! A equipe verá as mudanças ao reabrir o app.');
      setTimeout(() => setNotice(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar permissões');
    } finally {
      setSaving(false);
    }
  };

  const activeMeta = ROLE_TABS.find((r) => r.role === selectedRole) ?? ROLE_TABS[0];
  const visibleCatalog = catalog.filter((item) => item.scope === activeMeta.scope);

  const enabledCountForRole = (role: ConfigurableRole, scope: 'STAFF' | 'CUSTOMER') => {
    if (!matrix) return 0;
    return catalog
      .filter((c) => c.scope === scope)
      .reduce((acc, c) => acc + (matrix[role]?.[c.key] ? 1 : 0), 0);
  };

  return (
    <div className="rounded-2xl border border-orange-500/30 bg-gradient-to-br from-zinc-900/90 via-zinc-900/70 to-orange-950/20 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
            <ShieldCheck className="h-4 w-4 shrink-0 text-orange-400" /> Controle de Acessos por Perfil
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Defina exatamente o que cada pessoa vê ao entrar no aplicativo único (Gerente, Garçom,
            Cozinha, Motoboy e Cliente). O <strong>Dono</strong> mantém sempre acesso total.
          </p>
        </div>

        {canEdit && matrix && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={resetRoleToDefault}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-bold text-zinc-300 hover:border-zinc-500 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Padrão
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={saveMatrix}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 px-4 py-2 text-xs font-black text-white shadow-lg shadow-orange-950/40 hover:brightness-110 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Salvando...' : 'Salvar Permissões'}
            </button>
          </div>
        )}
      </div>

      {!canEdit && (
        <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          Somente o <strong>Dono (OWNER)</strong> pode alterar a matriz de acessos. Modo somente
          visualização.
        </div>
      )}

      {notice && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-bold text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Seletor de Perfis */}
      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {ROLE_TABS.map((item) => {
          const Icon = item.icon;
          const active = selectedRole === item.role;
          const totalInScope = catalog.filter((c) => c.scope === item.scope).length;
          const enabledCount = enabledCountForRole(item.role, item.scope);
          return (
            <button
              key={item.role}
              type="button"
              onClick={() => setSelectedRole(item.role)}
              className={`flex min-w-0 flex-col rounded-2xl border p-3 text-left transition ${
                active
                  ? `${item.accent} shadow-lg`
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <Icon className="h-4 w-4 shrink-0" />
                <span className="rounded-full bg-black/30 px-2 py-0.5 text-[10px] font-black">
                  {enabledCount}/{totalInScope}
                </span>
              </div>
              <p className="mt-2 truncate text-xs font-black text-white">{item.label}</p>
              <p className="mt-0.5 line-clamp-1 text-[10px] opacity-80">{item.subtitle}</p>
            </button>
          );
        })}
      </div>

      {/* Lista de Switches do Perfil Selecionado */}
      {matrix && (
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {visibleCatalog.map((perm) => {
            const checked = Boolean(matrix[selectedRole]?.[perm.key]);
            return (
              <button
                key={perm.key}
                type="button"
                role="switch" aria-checked={checked} disabled={!canEdit || saving}
                onClick={() => togglePerm(perm.key)}
                className={`flex min-w-0 items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition ${
                  checked
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-zinc-800 bg-zinc-950/70 opacity-75 hover:opacity-100'
                } ${!canEdit ? 'cursor-default' : 'cursor-pointer'}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-extrabold text-white">{perm.label}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                    {perm.description}
                  </p>
                </div>

                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    checked ? 'bg-emerald-500' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      checked ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
