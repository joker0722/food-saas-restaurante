import { requirePermission } from '../../common/middleware/permissions.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { requireActiveSubscriptionWrite } from '../../common/middleware/feature-gate.middleware.js';
import { cashRegisterService } from './cash-register.service.js';
import { escapeCsvCell } from '../../common/security/csv.js';
import { recordAuditLog } from '../../common/security/audit.service.js';

const openSchema = z.object({
  openingCents: z.number().int().nonnegative(),
});

const movementSchema = z.object({
  type: z.enum(['SUPPLY', 'WITHDRAWAL']),
  amountCents: z.number().int().positive(),
  reason: z.string().min(3).max(200),
});

const closeSchema = z.object({
  closingCents: z.number().int().nonnegative(),
  closingNotes: z.string().max(300).optional(),
});

export async function cashRegisterRoutes(app: FastifyInstance) {
  app.get('/api/v1/cash-register/current', { preHandler: [requireAuth, requirePermission('manage_cash_register')] }, async (request) => {
    const current = await cashRegisterService.getOpenRegister(request.auth!.tenantId);
    return { open: Boolean(current), register: current };
  });

  app.post(
    '/api/v1/cash-register/open',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_cash_register'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request, reply) => {
      const body = openSchema.parse(request.body);
      const register = await cashRegisterService.openRegister(
        request.auth!.tenantId,
        request.auth!.userId,
        body.openingCents
      );
      return reply.status(201).send(register);
    }
  );

  app.post(
    '/api/v1/cash-register/movements',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_cash_register'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request, reply) => {
      const body = movementSchema.parse(request.body);
      const movement = await cashRegisterService.addMovement(
        request.auth!.tenantId,
        request.auth!.userId,
        body
      );
      await recordAuditLog({
        tenantId: request.auth!.tenantId,
        userId: request.auth!.userId,
        userName: request.auth!.name,
        userRole: request.auth!.role,
        action: body.type === 'WITHDRAWAL' ? 'CASH_WITHDRAWAL' : 'CASH_SUPPLY',
        entityType: 'CashMovement',
        entityId: movement.id,
        details: { amountCents: body.amountCents, reason: body.reason },
        ipAddress: request.ip,
      });
      return reply.status(201).send(movement);
    }
  );

  app.post(
    '/api/v1/cash-register/close',
    { preHandler: [requireAuth, requirePermission('manage_cash_register')] },
    async (request) => {
      const body = closeSchema.parse(request.body);
      const result = await cashRegisterService.blindCloseRegister(request.auth!.tenantId, body);

      // Para CASHIER, oculta o esperado na resposta imediata (fechamento cego real)
      if (request.auth!.role === 'CASHIER') {
        return {
          closed: true,
          registerId: result.register.id,
          closedAt: result.register.closedAt,
          closingCents: result.register.closingCents,
        };
      }

      return result;
    }
  );

  app.get(
    '/api/v1/cash-register/history',
    { preHandler: [requireAuth, requirePermission('manage_cash_register')] },
    async (request) => {
      const rows = await prisma.cashRegister.findMany({
        where: { tenantId: request.auth!.tenantId },
        include: {
          openedBy: { select: { id: true, name: true } },
          movements: { include: { user: { select: { name: true } } } },
        },
        orderBy: { openedAt: 'desc' },
        take: 30,
      });

      return rows.map((r) => ({
        ...r,
        differenceCents:
          r.closingCents !== null && r.expectedCents !== null
            ? r.closingCents - r.expectedCents
            : null,
      }));
    }
  );

  // Exportação limpa para planilha / contador (mantida acessível mesmo em PAST_DUE)
  app.get(
    '/api/v1/cash-register/export.csv',
    { preHandler: [requireAuth, requirePermission('manage_cash_register')] },
    async (request, reply) => {
      const rows = await prisma.cashRegister.findMany({
        where: { tenantId: request.auth!.tenantId },
        include: { openedBy: { select: { name: true } } },
        orderBy: { openedAt: 'desc' },
        take: 100,
      });

      const header = 'ID,Operador,Abertura,Fechamento,Abertura_BRL,Contado_BRL,Esperado_BRL,Diferenca_BRL\n';
      const lines = rows.map((r) => {
        const diff =
          r.closingCents !== null && r.expectedCents !== null
            ? ((r.closingCents - r.expectedCents) / 100).toFixed(2)
            : '';
        return [
          escapeCsvCell(r.id),
          escapeCsvCell(r.openedBy.name),
          escapeCsvCell(r.openedAt.toISOString()),
          escapeCsvCell(r.closedAt?.toISOString() ?? ''),
          escapeCsvCell((r.openingCents / 100).toFixed(2)),
          escapeCsvCell(r.closingCents !== null ? (r.closingCents / 100).toFixed(2) : ''),
          escapeCsvCell(r.expectedCents !== null ? (r.expectedCents / 100).toFixed(2) : ''),
          escapeCsvCell(diff),
        ].join(',');
      });

      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="fechamento-caixa.csv"');
      return header + lines.join('\n');
    }
  );
}
