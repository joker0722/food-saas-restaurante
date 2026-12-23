import { requirePermission } from '../../common/middleware/permissions.js';
import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  ALL_PERMISSION_KEYS,
  mergeRolePermissions,
  PERMISSION_CATALOG,
  type ConfigurableRole,
} from '@food-saas/shared';
import { prisma } from '../../config/prisma.js';
import {
  invalidateUserAuthCache,
  requireAuth,
  requireRoles,
} from '../../common/middleware/auth.middleware.js';
import { featureGateService } from '../saas/feature-gate.service.js';
import { recordAuditLog } from '../../common/security/audit.service.js';
import { assertStaffRoleMutationAllowed } from '../../common/security/guards.js';
import { Errors } from '../../common/errors/app-error.js';

const createStaffSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email().max(160),
  password: z.string().min(6).max(128),
  role: z.enum(['MANAGER', 'CASHIER', 'KITCHEN', 'COURIER']),
  managerPin: z.string().min(4).max(8).optional(),
});

const updateStaffSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  role: z.enum(['OWNER', 'MANAGER', 'CASHIER', 'KITCHEN', 'COURIER']).optional(),
  isActive: z.boolean().optional(),
  managerPin: z.string().min(4).max(8).optional(),
});

const openingDaySchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  open: z.string().regex(/^\d{2}:\d{2}$/),
  close: z.string().regex(/^\d{2}:\d{2}$/),
  enabled: z.boolean(),
});

const updateTenantSettingsSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  phone: z.string().max(30).nullable().optional(),
  isOpen: z.boolean().optional(),
  estimatedMinutesMin: z.number().int().min(5).max(180).optional(),
  estimatedMinutesMax: z.number().int().min(5).max(240).optional(),
  minOrderCents: z.number().int().nonnegative().optional(),
  freeDeliveryMinCents: z.number().int().nonnegative().nullable().optional(),
  cashbackPercent: z.number().int().min(0).max(25).optional(),
  autoPauseOutOfStock: z.boolean().optional(),
  maxCashierDiscountPct: z.number().int().min(0).max(50).optional(),
  openingHoursJson: z.array(openingDaySchema).max(7).nullable().optional(),
});

export async function teamRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/team/users',
    { preHandler: [requireAuth, requirePermission('manage_team')] },
    async (request) => {
      return prisma.user.findMany({
        where: { tenantId: request.auth!.tenantId },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
          managerPinHash: true,
        },
        orderBy: { createdAt: 'asc' },
      }).then((rows) =>
        rows.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          isActive: u.isActive,
          hasManagerPin: Boolean(u.managerPinHash),
          createdAt: u.createdAt.toISOString(),
        }))
      );
    }
  );

  app.post(
    '/api/v1/team/users',
    { preHandler: [requireAuth, requirePermission('manage_team')] },
    async (request, reply) => {
      const body = createStaffSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const [entitlements, activeCount] = await Promise.all([
        featureGateService.getTenantEntitlements(tenantId),
        prisma.user.count({ where: { tenantId, isActive: true } }),
      ]);

      if (activeCount >= entitlements.limits.maxUsers) {
        throw Errors.forbidden(
          `Limite de ${entitlements.limits.maxUsers} usuários ativos do plano ${entitlements.planName} atingido`
        );
      }

      const passwordHash = await bcrypt.hash(body.password, 10);
      const managerPinHash = body.managerPin ? await bcrypt.hash(body.managerPin, 10) : null;

      const created = await prisma.user.create({
        data: {
          tenantId,
          name: body.name.trim(),
          email: body.email.toLowerCase().trim(),
          passwordHash,
          managerPinHash,
          role: body.role,
        },
        select: { id: true, name: true, email: true, role: true, isActive: true, createdAt: true },
      });

      await recordAuditLog({
        tenantId,
        userId: request.auth!.userId,
        userName: request.auth!.name,
        userRole: request.auth!.role,
        action: 'STAFF_CREATED',
        entityType: 'User',
        entityId: created.id,
        details: { email: created.email, role: created.role },
        ipAddress: request.ip,
      });

      return reply.status(201).send(created);
    }
  );

  app.patch(
    '/api/v1/team/users/:userId',
    { preHandler: [requireAuth, requirePermission('manage_team')] },
    async (request) => {
      const { userId } = request.params as { userId: string };
      const body = updateStaffSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const target = await prisma.user.findFirst({ where: { id: userId, tenantId } });
      if (!target) throw Errors.notFound('Funcionário não encontrado');

      // Bloqueia escalação de privilégio (MANAGER -> OWNER ou editar/desativar OWNER)
      assertStaffRoleMutationAllowed({
        actorUserId: request.auth!.userId,
        actorRole: request.auth!.role,
        targetUserId: target.id,
        targetCurrentRole: target.role,
        requestedRole: body.role,
        requestedIsActive: body.isActive,
      });

      const managerPinHash = body.managerPin ? await bcrypt.hash(body.managerPin, 10) : undefined;
      const updated = await prisma.user.update({
        where: { id: target.id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(managerPinHash !== undefined ? { managerPinHash } : {}),
        },
        select: { id: true, name: true, email: true, role: true, isActive: true },
      });

      // Revoga sessão imediatamente em caso de desativação (funcionário demitido) ou troca de papel
      invalidateUserAuthCache(target.id);
      if (body.isActive === false) {
        await prisma.refreshToken.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      await recordAuditLog({
        tenantId,
        userId: request.auth!.userId,
        userName: request.auth!.name,
        userRole: request.auth!.role,
        action: body.isActive === false ? 'STAFF_DEACTIVATED' : 'STAFF_UPDATED',
        entityType: 'User',
        entityId: updated.id,
        details: { role: updated.role, isActive: updated.isActive, pinReset: Boolean(body.managerPin) },
        ipAddress: request.ip,
      });

      return updated;
    }
  );

  app.get(
    '/api/v1/tenants/settings',
    { preHandler: [requireAuth, requirePermission('manage_team')] },
    async (request) => {
      return prisma.tenant.findUniqueOrThrow({
        where: { id: request.auth!.tenantId },
        select: {
          id: true,
          name: true,
          slug: true,
          phone: true,
          isOpen: true,
          estimatedMinutesMin: true,
          estimatedMinutesMax: true,
          minOrderCents: true,
          freeDeliveryMinCents: true,
          cashbackPercent: true,
          openingHoursJson: true,
          autoPauseOutOfStock: true,
          maxCashierDiscountPct: true,
        },
      });
    }
  );

  app.patch(
    '/api/v1/tenants/settings',
    { preHandler: [requireAuth, requirePermission('manage_team')] },
    async (request) => {
      const body = updateTenantSettingsSchema.parse(request.body);
      const updated = await prisma.tenant.update({
        where: { id: request.auth!.tenantId },
        data: {
          ...body,
          openingHoursJson:
            body.openingHoursJson === undefined
              ? undefined
              : body.openingHoursJson === null
                ? undefined
                : (body.openingHoursJson as object),
        },
      });
      const {tablePinHash,...settings}=updated;return settings;
    }
  );

  // Matriz de Permissões Configuráveis por Cargo/Perfil (Gerente, Caixa/Garçom, Cozinha, Motoboy, Cliente)
  app.get(
    '/api/v1/team/permissions',
    { preHandler: [requireAuth, requirePermission('manage_team')] },
    async (request) => {
      const tenant = await prisma.tenant.findUniqueOrThrow({
        where: { id: request.auth!.tenantId },
        select: { rolePermissionsJson: true },
      });
      return {
        matrix: mergeRolePermissions(tenant.rolePermissionsJson),
        catalog: PERMISSION_CATALOG,
      };
    }
  );

  app.put(
    '/api/v1/team/permissions',
    { preHandler: [requireAuth, requireRoles(['OWNER'])] },
    async (request) => {
      const bodySchema = z.object({
        matrix: z.record(z.string(), z.record(z.string(), z.boolean())),
      });
      const { matrix: rawMatrix } = bodySchema.parse(request.body);
      const allowedRoles = new Set<ConfigurableRole>([
        'MANAGER',
        'CASHIER',
        'KITCHEN',
        'COURIER',
        'CUSTOMER',
      ]);
      const allowedPermSet = new Set<string>(ALL_PERMISSION_KEYS);

      // Sanitização estrita por allowlist (anti-Mass Assignment)
      const cleanInput: Record<string, Record<string, boolean>> = {};
      for (const [role, perms] of Object.entries(rawMatrix)) {
        if (!allowedRoles.has(role as ConfigurableRole)) continue;
        cleanInput[role] = {};
        for (const [k, v] of Object.entries(perms)) {
          if (allowedPermSet.has(k) && typeof v === 'boolean') {
            cleanInput[role][k] = v;
          }
        }
      }

      const merged = mergeRolePermissions(cleanInput);
      const tenantId = request.auth!.tenantId;

      await prisma.tenant.update({
        where: { id: tenantId },
        data: { rolePermissionsJson: merged as unknown as object },
      });

      await recordAuditLog({
        tenantId,
        userId: request.auth!.userId,
        userName: request.auth!.name,
        userRole: request.auth!.role,
        action: 'ROLE_PERMISSIONS_UPDATED',
        entityType: 'Tenant',
        entityId: tenantId,
        details: { rolesUpdated: Object.keys(cleanInput) },
        ipAddress: request.ip,
      });

      return { saved: true, matrix: merged };
    }
  );
}
