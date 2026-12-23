export type UserRole = 'OWNER' | 'MANAGER' | 'CASHIER' | 'KITCHEN' | 'COURIER';

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  OWNER: 'Dono',
  MANAGER: 'Gerente',
  CASHIER: 'Caixa / Garçom',
  KITCHEN: 'Cozinha (KDS)',
  COURIER: 'Entregador (Motoboy)',
};

export function hasAllowedRole(role: UserRole, allowed: readonly UserRole[]): boolean {
  return allowed.includes(role);
}

export type ConfigurableRole = 'MANAGER' | 'CASHIER' | 'KITCHEN' | 'COURIER' | 'CUSTOMER';

export type PermissionKey =
  | 'view_operations'
  | 'manage_catalog'
  | 'view_margins'
  | 'manage_inventory'
  | 'manage_finance'
  | 'manage_cash_register'
  | 'manage_tables_waiter'
  | 'view_kds'
  | 'access_courier_app'
  | 'manage_marketing'
  | 'manage_team'
  | 'view_audit'
  | 'customer_delivery'
  | 'customer_table_qr'
  | 'customer_google_login'
  | 'customer_track_gps';

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  description: string;
  scope: 'STAFF' | 'CUSTOMER';
}

export const PERMISSION_CATALOG: readonly PermissionMeta[] = [
  {
    key: 'view_operations',
    label: 'Operação & Gráficos',
    description: 'Ver painel de pedidos, métricas em tempo real e gráficos de faturamento.',
    scope: 'STAFF',
  },
  {
    key: 'manage_catalog',
    label: 'Cardápio & Preços',
    description: 'Criar/editar produtos, pizzas, bordas, preços e disponibilidade.',
    scope: 'STAFF',
  },
  {
    key: 'view_margins',
    label: 'Calculadora de Margem & CMV',
    description: 'Visualizar custos de insumos, ficha técnica e margem líquida.',
    scope: 'STAFF',
  },
  {
    key: 'manage_inventory',
    label: 'Estoque & Insumos',
    description: 'Atualizar custos, dar entrada/saída e ajustar quantidades de estoque.',
    scope: 'STAFF',
  },
  {
    key: 'manage_finance',
    label: 'DRE, Despesas & Compras',
    description: 'Acessar relatórios financeiros, contas a pagar e DRE simplificada.',
    scope: 'STAFF',
  },
  {
    key: 'manage_cash_register',
    label: 'Caixa Cego & Sangria',
    description: 'Abrir/fechar turno de caixa, registrar sangrias e suprimentos.',
    scope: 'STAFF',
  },
  {
    key: 'manage_tables_waiter',
    label: 'App do Garçom & Mesas',
    description: 'Tirar pedidos extras na mesa, retirar itens, ver notinha e receber contas.',
    scope: 'STAFF',
  },
  {
    key: 'view_kds',
    label: 'Monitor de Cozinha (KDS)',
    description: 'Acompanhar fila da chapa/fritadeira e marcar itens/pedidos prontos.',
    scope: 'STAFF',
  },
  {
    key: 'access_courier_app',
    label: 'App do Motoboy & Rotas GPS',
    description: 'Assumir entregas, abrir Google Maps/Waze e transmitir GPS ao vivo.',
    scope: 'STAFF',
  },
  {
    key: 'manage_marketing',
    label: 'Cupons & Fidelidade CRM',
    description: 'Criar cupons de desconto e consultar carteira de clientes.',
    scope: 'STAFF',
  },
  {
    key: 'manage_team',
    label: 'Equipe & Configurações da Loja',
    description: 'Cadastrar funcionários e alterar configurações operacionais da loja.',
    scope: 'STAFF',
  },
  {
    key: 'view_audit',
    label: 'Auditoria de Segurança',
    description: 'Consultar histórico de cancelamentos, PINs e eventos de segurança.',
    scope: 'STAFF',
  },
  {
    key: 'customer_delivery',
    label: 'Pedir Delivery / Retirada',
    description: 'Permite que clientes façam pedidos de entrega ou retirada pelo cardápio.',
    scope: 'CUSTOMER',
  },
  {
    key: 'customer_table_qr',
    label: 'Pedir na Mesa sem Login',
    description: 'Permite pedidos na mesa via QR Code ou informando o número da mesa.',
    scope: 'CUSTOMER',
  },
  {
    key: 'customer_google_login',
    label: 'Login com Google',
    description: 'Habilita autenticação rápida com conta Google + cadastro básico pós-login.',
    scope: 'CUSTOMER',
  },
  {
    key: 'customer_track_gps',
    label: 'Mapa GPS do Motoboy ao Vivo',
    description: 'Exibe o mapa em tempo real com a rota do entregador na tela do cliente.',
    scope: 'CUSTOMER',
  },
] as const;

export type RolePermissionsMatrix = Record<ConfigurableRole, Record<PermissionKey, boolean>>;

function buildPermMap(enabled: PermissionKey[]): Record<PermissionKey, boolean> {
  const set = new Set<PermissionKey>(enabled);
  const out = {} as Record<PermissionKey, boolean>;
  for (const p of PERMISSION_CATALOG) {
    out[p.key] = set.has(p.key);
  }
  return out;
}

export const DEFAULT_ROLE_PERMISSIONS: RolePermissionsMatrix = {
  MANAGER: buildPermMap([
    'view_operations',
    'manage_catalog',
    'view_margins',
    'manage_inventory',
    'manage_finance',
    'manage_cash_register',
    'manage_tables_waiter',
    'view_kds',
    'access_courier_app',
    'manage_marketing',
    'manage_team',
    'view_audit',
  ]),
  CASHIER: buildPermMap(['manage_cash_register', 'manage_tables_waiter', 'view_kds']),
  KITCHEN: buildPermMap(['view_kds']),
  COURIER: buildPermMap(['access_courier_app']),
  CUSTOMER: buildPermMap([
    'customer_delivery',
    'customer_table_qr',
    'customer_google_login',
    'customer_track_gps',
  ]),
};

export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_CATALOG.map((p) => p.key);

export function mergeRolePermissions(raw: unknown): RolePermissionsMatrix {
  const result: RolePermissionsMatrix = {
    MANAGER: { ...DEFAULT_ROLE_PERMISSIONS.MANAGER },
    CASHIER: { ...DEFAULT_ROLE_PERMISSIONS.CASHIER },
    KITCHEN: { ...DEFAULT_ROLE_PERMISSIONS.KITCHEN },
    COURIER: { ...DEFAULT_ROLE_PERMISSIONS.COURIER },
    CUSTOMER: { ...DEFAULT_ROLE_PERMISSIONS.CUSTOMER },
  };

  if (!raw || typeof raw !== 'object') return result;
  const obj = raw as Record<string, unknown>;

  for (const role of Object.keys(result) as ConfigurableRole[]) {
    const roleRaw = obj[role];
    if (!roleRaw || typeof roleRaw !== 'object') continue;
    const roleMap = roleRaw as Record<string, unknown>;
    for (const key of ALL_PERMISSION_KEYS) {
      if (typeof roleMap[key] === 'boolean') {
        result[role][key] = roleMap[key] as boolean;
      }
    }
  }
  return result;
}
