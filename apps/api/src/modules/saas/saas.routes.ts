import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { requireAuth, requireRoles, signAccessToken } from '../../common/middleware/auth.middleware.js';
import { issueSessionCookies } from '../auth/auth.routes.js';
import { featureGateService } from './feature-gate.service.js';
import { getPixProvider } from '../payments/pix.provider.js';
import { isReservedTenantSlug } from '../../common/security/guards.js';
import { Errors } from '../../common/errors/app-error.js';

const overrideSchema = z.object({
  featureKey: z.string().min(1).max(64),
  enabledBool: z.boolean().nullable().optional(),
  limitInt: z.number().int().nullable().optional(),
  reason: z.string().max(80).default('MANUAL_OVERRIDE'),
  expiresAt: z.string().datetime().nullable().optional(),
});

const changePlanSchema = z.object({
  planCode: z.enum(['ESSENCIAL', 'PRO', 'ENTERPRISE']),
  billingCycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
});

const selfServiceRegisterSchema = z.object({
  storeName: z.string().min(3).max(80),
  slug: z
    .string()
    .min(3)
    .max(40)
    .regex(/^[a-z0-9-]+$/, 'Slug deve conter apenas letras minúsculas, números e hífen'),
  ownerName: z.string().min(2).max(100),
  email: z.string().email().max(160),
  password: z.string().min(6).max(128),
  phone: z.string().max(30).optional(),
  planCode: z.enum(['ESSENCIAL', 'PRO', 'ENTERPRISE']).default('PRO'),
});

function assertSaasBillingMutationAllowed(request: FastifyRequest): void {
  if (env.NODE_ENV !== 'production') return;

  if (!env.PLATFORM_ADMIN_KEY) {
    throw Errors.forbidden('Alteração manual de assinatura bloqueada em produção');
  }

  const provided = String(request.headers['x-platform-admin-key'] ?? '');
  const expectedBuf = Buffer.from(env.PLATFORM_ADMIN_KEY);
  const providedBuf = Buffer.from(provided);
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    throw Errors.forbidden('Chave de administração da plataforma inválida');
  }
}

export async function saasRoutes(app: FastifyInstance) {
  app.get('/api/v1/saas/plans', async () => {
    return prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
      include: {
        features: { include: { feature: true } },
      },
    });
  });

  /**
   * Onboarding Self-Service: cria nova loja multi-tenant + 14 dias grátis + login imediato.
   */
  app.post(
    '/api/v1/public/saas/register',
    {
      config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      const body = selfServiceRegisterSchema.parse(request.body);
      const slug = body.slug.toLowerCase().trim();
      if (isReservedTenantSlug(slug)) {
        throw Errors.conflict('Este endereço é reservado pelo sistema. Escolha outro slug.');
      }

      const existingSlug = await prisma.tenant.findUnique({ where: { slug } });
      if (existingSlug) {
        throw Errors.conflict('Este endereço de cardápio (slug) já está em uso');
      }

      const plan = await prisma.plan.findUnique({ where: { code: body.planCode } });
      if (!plan) throw Errors.notFound('Plano selecionado não encontrado');

      const passwordHash = await bcrypt.hash(body.password, 10);
      const demoPin = env.NODE_ENV === 'development' && process.env.SEED_MANAGER_PIN;
      const pinHash = demoPin ? await bcrypt.hash(demoPin, 10) : null;
      const now = new Date();
      const trialEnd = new Date(now.getTime() + plan.trialDays * 24 * 60 * 60 * 1000);

      const { tenant, user } = await prisma.$transaction(async (tx) => {
        const tenantRow = await tx.tenant.create({
          data: {
            name: body.storeName.trim(),
            slug,
            phone: body.phone?.trim() || null,
            isOpen: true,
          },
        });

        await tx.tenantCounter.create({
          data: { tenantId: tenantRow.id, lastOrderNumber: 0 },
        });

        const ownerUser = await tx.user.create({
          data: {
            tenantId: tenantRow.id,
            name: body.ownerName.trim(),
            email: body.email.toLowerCase().trim(),
            passwordHash,
            managerPinHash: pinHash,
            role: 'OWNER',
          },
        });

        await tx.subscription.create({
          data: {
            tenantId: tenantRow.id,
            planId: plan.id,
            status: 'TRIALING',
            billingCycle: 'MONTHLY',
            currentPeriodStart: now,
            currentPeriodEnd: trialEnd,
          },
        });

        // Estrutura inicial pronta para começar a vender em 5 minutos
        await tx.category.create({
          data: { tenantId: tenantRow.id, name: 'Destaques', station: 'CHAPA', sortOrder: 1 },
        });
        await tx.deliveryZone.create({
          data: {
            tenantId: tenantRow.id,
            name: 'Centro / Região Principal',
            feeCents: 700,
            estimatedMinutes: 35,
            minOrderCents: 2000,
          },
        });

        return { tenant: tenantRow, user: ownerUser };
      });

      const sessionId=globalThis.crypto.randomUUID();
      const accessToken = signAccessToken({sessionId,
        userId: user.id,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        role: user.role,
        name: user.name,
        email: user.email,
      });

      await issueSessionCookies(reply, {sessionId,
        userId: user.id,
        tenantId: tenant.id,
        accessToken,
      });

      return reply.status(201).send({
        accessToken,
        user: {
          id: user.id,
          tenantId: tenant.id,
          tenantSlug: tenant.slug,
          tenantName: tenant.name,
          name: user.name,
          email: user.email,
          role: user.role,
        },
        trialEndsAt: trialEnd.toISOString(),
      });
    }
  );

  app.get('/api/v1/saas/entitlements', { preHandler: [requireAuth] }, async (request) => {
    const [entitlements, allFlags, activeUsersCount] = await Promise.all([
      featureGateService.getTenantEntitlements(request.auth!.tenantId),
      prisma.featureFlag.findMany({ orderBy: { key: 'asc' } }),
      prisma.user.count({ where: { tenantId: request.auth!.tenantId, isActive: true } }),
    ]);

    return {
      ...entitlements,
      usage: { activeUsersCount },
      catalogFlags: allFlags,
    };
  });

  // Faturas SaaS com cobrança Pix real/simulada
  app.get(
    '/api/v1/saas/invoices',
    { preHandler: [requireAuth, requireRoles(['OWNER'])] },
    async (request) => {
      return prisma.subscriptionInvoice.findMany({
        where: { tenantId: request.auth!.tenantId },
        orderBy: { createdAt: 'desc' },
        take: 24,
      });
    }
  );

  app.post(
    '/api/v1/saas/invoices/generate',
    { preHandler: [requireAuth, requireRoles(['OWNER'])] },
    async (request, reply) => {
      const tenantId = request.auth!.tenantId;
      const sub = await prisma.subscription.findFirst({
        where: { tenantId },
        include: { plan: true, tenant: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      });
      if (!sub) throw Errors.notFound('Assinatura não encontrada');

      const amountCents =
        sub.billingCycle === 'YEARLY' ? sub.plan.priceYearlyCents : sub.plan.priceMonthlyCents;
      const idempotencyKey = `inv_${tenantId}_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      const pixProvider = getPixProvider();
      const charge = await pixProvider.createPixCharge({
        orderId: sub.id,
        orderNumber: Math.floor(Date.now() / 1000) % 100000,
        amountCents,
        description: `Assinatura ${sub.plan.name} - ${sub.tenant.name}`,
        idempotencyKey,
        expiresAt,
      });

      const invoice = await prisma.subscriptionInvoice.create({
        data: {
          tenantId,
          subscriptionId: sub.id,
          amountCents,
          status: 'PENDING',
          dueDate: expiresAt,
          providerRef: charge.externalId,
          pixCopyPaste: charge.pixCopyPaste,
          idempotencyKey,
        },
      });

      return reply.status(201).send({ invoice, pixQrCode: charge.pixQrCode });
    }
  );

  app.post(
    '/api/v1/dev/saas/invoices/:invoiceId/simulate-paid',
    { preHandler: [requireAuth, requireRoles(['OWNER'])] },
    async (request) => {
      if (env.NODE_ENV === 'production') {
        throw Errors.forbidden('Simulação de fatura bloqueada em produção');
      }
      const { invoiceId } = request.params as { invoiceId: string };
      const tenantId = request.auth!.tenantId;

      const inv = await prisma.subscriptionInvoice.findFirst({
        where: { id: invoiceId, tenantId },
      });
      if (!inv) throw Errors.notFound('Fatura não encontrada');

      const now = new Date();
      const nextPeriod = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

      await prisma.$transaction(async (tx) => {
        await tx.subscriptionInvoice.update({
          where: { id: inv.id },
          data: { status: 'PAID', paidAt: now },
        });
        await tx.subscription.update({
          where: { id: inv.subscriptionId },
          data: { status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: nextPeriod },
        });
      });

      featureGateService.invalidate(tenantId);
      return { paid: true, invoiceId: inv.id };
    }
  );

  app.post(
    '/api/v1/saas/overrides',
    { preHandler: [requireAuth, requireRoles(['OWNER'])] },
    async (request) => {
      assertSaasBillingMutationAllowed(request);
      const body = overrideSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const flag = await prisma.featureFlag.findUnique({ where: { key: body.featureKey } });
      if (!flag) throw Errors.notFound('Feature flag não encontrada');

      const override = await prisma.tenantFeatureOverride.upsert({
        where: { tenantId_featureId: { tenantId, featureId: flag.id } },
        update: {
          enabledBool: body.enabledBool ?? null,
          limitInt: body.limitInt ?? null,
          reason: body.reason,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        },
        create: {
          tenantId,
          featureId: flag.id,
          enabledBool: body.enabledBool ?? null,
          limitInt: body.limitInt ?? null,
          reason: body.reason,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        },
      });

      featureGateService.invalidate(tenantId);
      const entitlements = await featureGateService.getTenantEntitlements(tenantId);
      return { override, entitlements };
    }
  );

  app.patch(
    '/api/v1/saas/subscription',
    { preHandler: [requireAuth, requireRoles(['OWNER'])] },
    async (request) => {
      assertSaasBillingMutationAllowed(request);
      const body = changePlanSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const plan = await prisma.plan.findUnique({ where: { code: body.planCode } });
      if (!plan) throw Errors.notFound('Plano não encontrado');

      const now = new Date();
      const periodDays = body.billingCycle === 'YEARLY' ? 365 : 30;
      const periodEnd = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);

      const existing = await prisma.subscription.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
      });

      const sub = existing
        ? await prisma.subscription.update({
            where: { id: existing.id },
            data: {
              planId: plan.id,
              billingCycle: body.billingCycle,
              status: 'ACTIVE',
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
            },
          })
        : await prisma.subscription.create({
            data: {
              tenantId,
              planId: plan.id,
              billingCycle: body.billingCycle,
              status: 'ACTIVE',
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
            },
          });

      featureGateService.invalidate(tenantId);
      return {
        subscription: sub,
        entitlements: await featureGateService.getTenantEntitlements(tenantId),
      };
    }
  );
}
