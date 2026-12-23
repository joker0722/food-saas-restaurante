import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../config/prisma.js';
import { requirePermission } from '../middleware/permissions.js';
import { requireAuth } from '../middleware/auth.middleware.js';

export interface AuditEntryInput {
  tenantId: string;
  userId?: string | null;
  userName: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

export async function recordAuditLog(input: AuditEntryInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId ?? null,
        userName: input.userName,
        userRole: input.userRole,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        detailsJson: (input.details ?? undefined) as object | undefined,
        ipAddress: input.ipAddress ?? null,
      },
    });
  } catch (err) {
    // Nunca quebra a operação principal caso ocorra falha transitória de log
    console.error('[audit-log] Falha ao registrar auditoria');
  }
}

export async function auditRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/audit-logs',
    { preHandler: [requireAuth, requirePermission('view_audit')] },
    async (request) => {
      const query = z.object({limit:z.coerce.number().int().min(1).max(200).default(60),action:z.string().max(120).optional()}).parse(request.query);
      const take=query.limit;

      return prisma.auditLog.findMany({
        where: {
          tenantId: request.auth!.tenantId,
          ...(query.action ? { action: query.action } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take,
      });
    }
  );
}
