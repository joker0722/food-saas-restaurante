import type { PermissionKey, UserRole } from '@food-saas/shared';

export type Staff = {
  id:string;
  role: UserRole;
  name: string;
  tenantName: string;
  tenantSlug: string;
  permissions: PermissionKey[];
};

export function can(user: Staff, ...keys: PermissionKey[]) {
  return user.role === 'OWNER' || keys.some(key => user.permissions.includes(key));
}

export function hasPanel(user: Staff) {
  return can(user, 'manage_team', 'manage_inventory', 'manage_catalog', 'view_operations',
    'view_margins', 'view_audit', 'manage_finance', 'manage_marketing', 'manage_cash_register', 'manage_tables_waiter');
}

export function staffHome(user: Staff) {
  if (user.role === 'COURIER' && can(user, 'access_courier_app')) return '/motoboy';
  if (user.role === 'CASHIER' && can(user, 'manage_tables_waiter')) return '/garcom';
  if (user.role === 'KITCHEN' && can(user, 'view_kds')) return '/cozinha';
  if (hasPanel(user)) return '/admin';
  if (can(user, 'access_courier_app')) return '/motoboy';
  if (can(user, 'view_kds')) return '/cozinha';
  return '/hub';
}
