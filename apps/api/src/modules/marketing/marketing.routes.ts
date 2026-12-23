import { cards,current } from '../loyalty/cards.js';
import { requirePermission } from '../../common/middleware/permissions.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { resolvePublicTenant } from '../../common/middleware/tenant-public.middleware.js';
import { requireActiveSubscriptionWrite } from '../../common/middleware/feature-gate.middleware.js';
import { Errors } from '../../common/errors/app-error.js';
import { evaluateCouponDiscount, normalizePhone } from './marketing.service.js';

const createCouponSchema = z.object({
  code: z.string().min(3).max(32),
  type: z.enum(['PERCENT', 'FIXED', 'FREE_DELIVERY']).default('PERCENT'),
  value: z.number().int().nonnegative(),
  minOrderCents: z.number().int().nonnegative().default(0),
  maxUses: z.number().int().positive().nullable().optional(),
  firstOrderOnly: z.boolean().default(false),
  expiresAt: z.string().datetime().nullable().optional(),
});

const validateCouponPublicSchema = z.object({
  code: z.string().min(2).max(32),
  subtotalCents: z.number().int().nonnegative(),
  deliveryFeeCents: z.number().int().nonnegative().default(0),
  customerPhone: z.string().max(30).optional(),
});

export async function marketingRoutes(app: FastifyInstance) {
  // Validação pública de cupom no carrinho do Cardápio Digital
  app.post(
    '/api/v1/public/:slug/coupons/validate',
    {
      preHandler: [resolvePublicTenant],
      config: { rateLimit: { max: 30, timeWindow: '5 minutes' } },
    },
    async (request) => {
      const body = validateCouponPublicSchema.parse(request.body);
      const tenantId = request.publicTenantId!;
      const normalizedCode = body.code.trim().toUpperCase();

      const coupon = await prisma.coupon.findUnique({
        where: { tenantId_code: { tenantId, code: normalizedCode } },
      });
      if (!coupon) throw Errors.notFound('Cupom não encontrado');

      const wallet=(await current(request,tenantId))?.wallet;

      const result = evaluateCouponDiscount({
        coupon,
        subtotalCents: body.subtotalCents,
        deliveryFeeCents: body.deliveryFeeCents,
        customerPreviousOrdersCount: wallet?.totalOrders ?? 0,
      });

      return {
        valid: true,
        code: coupon.code,
        type: coupon.type,
        ...result,
      };
    }
  );

  cards(app);

  // CRUD de Cupons no Admin
  app.get(
    '/api/v1/marketing/coupons',
    { preHandler: [requireAuth, requirePermission('manage_marketing')] },
    async (request) => {
      return prisma.coupon.findMany({
        where: { tenantId: request.auth!.tenantId },
        orderBy: { createdAt: 'desc' },
      });
    }
  );

  app.post(
    '/api/v1/marketing/coupons',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_marketing'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request, reply) => {
      const body = createCouponSchema.parse(request.body);
      const created = await prisma.coupon.create({
        data: {
          tenantId: request.auth!.tenantId,
          code: body.code.trim().toUpperCase(),
          type: body.type,
          value: body.value,
          minOrderCents: body.minOrderCents,
          maxUses: body.maxUses ?? null,
          firstOrderOnly: body.firstOrderOnly,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        },
      });
      return reply.status(201).send(created);
    }
  );

  app.patch(
    '/api/v1/marketing/coupons/:couponId',
    { preHandler: [requireAuth, requirePermission('manage_marketing')] },
    async (request) => {
      const { couponId } = request.params as { couponId: string };
      const { isActive } = z.object({ isActive: z.boolean() }).parse(request.body);
      const existing = await prisma.coupon.findFirst({
        where: { id: couponId, tenantId: request.auth!.tenantId },
      });
      if (!existing) throw Errors.notFound('Cupom não encontrado');
      return prisma.coupon.update({ where: { id: existing.id }, data: { isActive } });
    }
  );

  // CRM de Clientes & Reativação WhatsApp
  app.get(
    '/api/v1/marketing/customers',
    { preHandler: [requireAuth, requirePermission('manage_marketing')] },
    async (request) => {
      const tenantId = request.auth!.tenantId;
      const [tenant, wallets] = await Promise.all([
        prisma.tenant.findUniqueOrThrow({
          where: { id: tenantId },
          select: { name: true, slug: true },
        }),
        prisma.customerWallet.findMany({
          where: { tenantId,guestHash:null },
          orderBy: { lastOrderAt: 'desc' },
          take: 100,
        }),
      ]);

      const nowMs = Date.now();
      return wallets.map((w) => {
        const daysInactive = w.lastOrderAt
          ? Math.floor((nowMs - w.lastOrderAt.getTime()) / (24 * 60 * 60 * 1000))
          : 999;
        const waPhone = w.phone.startsWith('55') ? w.phone : `55${w.phone}`;
        const msg = encodeURIComponent(
          `Olá ${w.name ?? ''}! Sentimos sua falta no ${tenant.name} 🍔. Você tem R$ ${(w.balanceCents / 100).toFixed(2).replace('.', ',')} de cashback disponível + cupom BEMVINDO10! Peça direto sem taxas.`
        );
        return {
          id: w.id,
          name: w.name ?? 'Cliente',
          phone: w.phone,
          balanceCents: w.balanceCents,
          totalOrders: w.totalOrders,
          totalSpentCents: w.totalSpentCents,
          lastOrderAt: w.lastOrderAt?.toISOString() ?? null,
          daysInactive,
          whatsappReactivationUrl: `https://wa.me/${waPhone}?text=${msg}`,
        };
      });
    }
  );
}
