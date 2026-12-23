import type { FastifyRequest } from 'fastify';
import { mergeRolePermissions, type PermissionKey } from '@food-saas/shared';
import { prisma } from '../../config/prisma.js';
import { Errors } from '../errors/app-error.js';

export async function tenantPermissions(tenantId: string) {
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId, isActive: true },
    select: { rolePermissionsJson: true },
  });
  if (!tenant) throw Errors.forbidden('Loja indisponível');
  return mergeRolePermissions(tenant.rolePermissionsJson);
}

export async function checkCustomer(tenantId: string, key: PermissionKey) {
  if (!(await tenantPermissions(tenantId)).CUSTOMER[key]) {
    throw Errors.forbidden('Esta opção foi desativada pela loja.');
  }
}

export function requirePermission(...keys: PermissionKey[]) {
  return async (request: FastifyRequest) => {
    const auth = request.auth;
    if (!auth) throw Errors.unauthorized();
    if (auth.role === 'OWNER') return;
    const grants = (await tenantPermissions(auth.tenantId))[auth.role];
    if (!keys.some(key => grants[key])) throw Errors.forbidden('Seu perfil não tem acesso a esta ação.');
  };
}
