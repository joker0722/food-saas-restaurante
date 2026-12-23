import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { Errors } from '../../common/errors/app-error.js';
import { isReservedTenantSlug } from '../../common/security/guards.js';
import { deriveJwtKey, loginBruteForceGuard } from '../../common/security/defense.service.js';
import { featureGateService } from '../saas/feature-gate.service.js';
import { getPixProvider } from '../payments/pix.provider.js';

// Sessões administrativas são locais ao processo e expiram também no logout e reinício.
const sessions = new Map<string, number>();
interface MasterClaims {
  jti: string;
  tokenType: 'MASTER';
  scope: 'PLATFORM_SUPERADMIN';
}

function getExpectedMasterKey(): string {
  if (env.PLATFORM_ADMIN_KEY && env.PLATFORM_ADMIN_KEY.trim().length > 0) {
    return env.PLATFORM_ADMIN_KEY.trim();
  }
  throw Errors.forbidden('Painel Master indisponível');
}

function getMasterSigningKey(): string {
  return deriveJwtKey(env.JWT_SECRET, 'master');
}

function signMasterToken(): string {
  const now = Date.now();
  for (const [id, expires] of sessions) if (expires <= now) sessions.delete(id);
  const jti = crypto.randomUUID();
  sessions.set(jti, now + 8 * 60 * 60 * 1000);
  const claims: MasterClaims = { jti, tokenType: 'MASTER', scope: 'PLATFORM_SUPERADMIN' };
  return jwt.sign(claims, getMasterSigningKey(), {
    algorithm: 'HS256',
    issuer: 'food-saas',
    audience: 'food-saas-master',
    expiresIn: '8h',
  });
}

function verifyMasterToken(token: string): MasterClaims {
  try {
    const decoded = jwt.verify(token, getMasterSigningKey(), {
      algorithms: ['HS256'],
      issuer: 'food-saas',
      audience: 'food-saas-master',
    }) as Partial<MasterClaims>;
    if (
      !env.PLATFORM_ADMIN_KEY?.trim() ||
      !decoded.jti ||
      (sessions.get(decoded.jti) ?? 0) <= Date.now() ||
      !Number.isSafeInteger((decoded as jwt.JwtPayload).exp) ||
      decoded.tokenType !== 'MASTER' ||
      decoded.scope !== 'PLATFORM_SUPERADMIN'
    ) {
      throw new Error('Invalid master token');
    }
    return { jti: decoded.jti, tokenType: 'MASTER', scope: 'PLATFORM_SUPERADMIN' };
  } catch {
    throw Errors.unauthorized('Sessão Master inválida ou expirada');
  }
}

export async function requireMasterAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  const cookieToken = (request as FastifyRequest & { cookies?: Record<string, string | undefined> })
    .cookies?.fs_master;
  const raw = header?.startsWith('Bearer ') ? header.slice(7).trim() : cookieToken;
  if (!raw) throw Errors.unauthorized('Acesso restrito ao Gerenciador Geral (Master)');
  verifyMasterToken(raw);
}

const masterLoginSchema = z.object({
  masterKey: z.string().min(4).max(160),
});

const createTenantSchema = z.object({
  storeName: z.string().min(2).max(100),
  slug: z
    .string()
    .min(3)
    .max(40)
    .regex(/^[a-z0-9-]+$/, 'Slug deve conter apenas letras minúsculas, números e hífen'),
  ownerName: z.string().min(2).max(100),
  ownerEmail: z.string().email().max(160),
  ownerPassword: z.string().min(6).max(128),
  phone: z.string().max(30).optional(),
  planCode: z.enum(['ESSENCIAL', 'PRO', 'ENTERPRISE']).default('PRO'),
  billingCycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
  initialStatus: z.enum(['TRIALING', 'ACTIVE']).default('ACTIVE'),
});

const updateTenantMasterSchema = z.object({
  isActive: z.boolean().optional(),
  isOpen: z.boolean().optional(),
  planCode: z.enum(['ESSENCIAL', 'PRO', 'ENTERPRISE']).optional(),
  billingCycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
  subscriptionStatus: z.enum(['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED']).optional(),
  graceDays: z.number().int().min(0).max(30).optional(),
  maxCashierDiscountPct: z.number().int().min(0).max(50).optional(),
  autoPauseOutOfStock: z.boolean().optional(),
  cashbackPercent: z.number().int().min(0).max(25).optional(),
  minOrderCents: z.number().int().nonnegative().optional(),
});

const toggleFeatureSchema = z.object({
  featureKey: z.string().min(1).max(64),
  enabledBool: z.boolean().nullable(),
  limitInt: z.number().int().nullable().optional(),
  reason: z.string().max(80).default('MASTER_PANEL'),
});

const createInvoiceSchema = z.object({
  amountCents: z.number().int().positive().max(100_000_000).optional(),
  dueDays: z.number().int().min(1).max(60).default(5),
});

const updateInvoiceStatusSchema = z.object({
  status: z.enum(['PAID', 'PENDING', 'FAILED', 'VOID']),
  markTenantPastDue: z.boolean().optional(),
});

export async function masterRoutes(app: FastifyInstance) {
  app.post(
    '/api/v1/master/login',
    {
      config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      const body = masterLoginSchema.parse(request.body);
      const lock = loginBruteForceGuard.isLocked('master', request.ip);
      if (lock.locked) {
        throw Errors.tooManyRequests(
          `Muitas tentativas inválidas. Aguarde ${Math.ceil(lock.retryAfterSeconds / 60)} min.`,
        );
      }

      const expected = getExpectedMasterKey();
      const expectedBuf = Buffer.from(expected);
      const providedBuf = Buffer.from(body.masterKey.trim());
      const valid =
        expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);

      if (!valid) {
        loginBruteForceGuard.recordFailure('master', request.ip);
        throw Errors.unauthorized('Chave Master inválida');
      }

      loginBruteForceGuard.recordSuccess('master', request.ip);
      const token = signMasterToken();
      reply.setCookie('fs_master', token, {
        httpOnly: true,
        secure: env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 8 * 60 * 60,
      });

      return { authenticated: true };
    },
  );

  app.post('/api/v1/master/logout', async (request, reply) => {
    const token = request.cookies?.fs_master;
    if (token) {
      try {
        sessions.delete(verifyMasterToken(token).jti);
      } catch {
        /* Já expirada. */
      }
    }
    reply.clearCookie('fs_master', { path: '/' });
    return { loggedOut: true };
  });

  app.get('/api/v1/master/me', { preHandler: [requireMasterAuth] }, async () => {
    return {
      authenticated: true,
      role: 'PLATFORM_SUPERADMIN',
      environment: env.NODE_ENV,
    };
  });

  /**
   * Visão geral global de TODOS os restaurantes, MRR, inadimplência e saúde do sistema.
   */
  app.get('/api/v1/master/overview', { preHandler: [requireMasterAuth] }, async () => {
    const dbStart = Date.now();
    const [tenants, invoices, totalOrders, revenueAgg, plans, allFlags] = await Promise.all([
      prisma.tenant.findMany({
        include: {
          subscriptions: {
            include: { plan: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
          _count: { select: { users: true, orders: true, products: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.subscriptionInvoice.findMany({
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      prisma.order.count(),
      prisma.order.aggregate({
        where: { status: { not: 'CANCELED' } },
        _sum: { totalCents: true },
      }),
      prisma.plan.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
      prisma.featureFlag.findMany({ orderBy: { key: 'asc' } }),
    ]);
    const dbLatencyMs = Date.now() - dbStart;

    let mrrCents = 0;
    let activeCount = 0;
    let trialingCount = 0;
    let pastDueCount = 0;
    let suspendedCount = 0;
    let openStoresCount = 0;

    for (const t of tenants) {
      if (!t.isActive) suspendedCount++;
      if (t.isActive && t.isOpen) openStoresCount++;
      const sub = t.subscriptions[0];
      if (!sub) continue;
      if (sub.status === 'ACTIVE') {
        activeCount++;
        mrrCents +=
          sub.billingCycle === 'YEARLY'
            ? Math.round(sub.plan.priceYearlyCents / 12)
            : sub.plan.priceMonthlyCents;
      } else if (sub.status === 'TRIALING') {
        trialingCount++;
      } else if (sub.status === 'PAST_DUE') {
        pastDueCount++;
      }
    }

    const now = Date.now();
    let paidInvoicesCents = 0;
    let pendingInvoicesCents = 0;
    let overdueInvoicesCount = 0;

    for (const inv of invoices) {
      if (inv.status === 'PAID') {
        paidInvoicesCents += inv.amountCents;
      } else if (inv.status === 'PENDING' || inv.status === 'FAILED') {
        pendingInvoicesCents += inv.amountCents;
        if (inv.status === 'FAILED' || inv.dueDate.getTime() < now) {
          overdueInvoicesCount++;
        }
      }
    }

    return {
      kpis: {
        totalTenants: tenants.length,
        activeCount,
        trialingCount,
        pastDueCount,
        suspendedCount,
        openStoresCount,
        mrrCents,
        paidInvoicesCents,
        pendingInvoicesCents,
        overdueInvoicesCount,
        totalPlatformOrders: totalOrders,
        platformGmvCents: revenueAgg._sum.totalCents ?? 0,
      },
      systemHealth: {
        status: 'HEALTHY',
        dbLatencyMs,
        uptimeSeconds: Math.round(process.uptime()),
        memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
        pixProvider: env.PIX_PROVIDER,
        environment: env.NODE_ENV,
      },
      plans,
      catalogFlags: allFlags,
    };
  });

  /**
   * Lista detalhada de TODOS os clientes (sistemas integrados), planos, pagamento e configurações.
   */
  app.get('/api/v1/master/tenants', { preHandler: [requireMasterAuth] }, async () => {
    const tenants = await prisma.tenant.findMany({
      include: {
        subscriptions: {
          include: { plan: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        users: {
          where: { role: 'OWNER' },
          select: { id: true, name: true, email: true },
          take: 1,
        },
        invoices: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        _count: { select: { users: true, orders: true, products: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const results = await Promise.all(
      tenants.map(async (t) => {
        const [entitlements, rev] = await Promise.all([
          featureGateService.getTenantEntitlements(t.id),
          prisma.order.aggregate({
            where: { tenantId: t.id, status: { not: 'CANCELED' } },
            _sum: { totalCents: true },
          }),
        ]);
        const sub = t.subscriptions[0];
        const lastInv = t.invoices[0];
        const owner = t.users[0];

        return {
          id: t.id,
          name: t.name,
          slug: t.slug,
          phone: t.phone,
          isActive: t.isActive,
          isOpen: t.isOpen,
          maxCashierDiscountPct: t.maxCashierDiscountPct,
          autoPauseOutOfStock: t.autoPauseOutOfStock,
          cashbackPercent: t.cashbackPercent,
          minOrderCents: t.minOrderCents,
          createdAt: t.createdAt.toISOString(),
          owner: owner ?? null,
          counts: t._count,
          gmvCents: rev._sum.totalCents ?? 0,
          subscription: sub
            ? {
                id: sub.id,
                status: sub.status,
                billingCycle: sub.billingCycle,
                planCode: sub.plan.code,
                planName: sub.plan.name,
                priceMonthlyCents: sub.plan.priceMonthlyCents,
                currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
                graceUntil: sub.graceUntil?.toISOString() ?? null,
              }
            : null,
          lastInvoice: lastInv
            ? {
                id: lastInv.id,
                amountCents: lastInv.amountCents,
                status: lastInv.status,
                dueDate: lastInv.dueDate.toISOString(),
                paidAt: lastInv.paidAt?.toISOString() ?? null,
              }
            : null,
          entitlements,
        };
      }),
    );

    return results;
  });

  /**
   * Integra um novo cliente/restaurante diretamente pelo Painel Master.
   */
  app.post('/api/v1/master/tenants', { preHandler: [requireMasterAuth] }, async (request, reply) => {
    const body = createTenantSchema.parse(request.body);
    const slug = body.slug.toLowerCase().trim();
    if (isReservedTenantSlug(slug)) {
      throw Errors.conflict('Este slug é reservado pelo sistema');
    }

    const exists = await prisma.tenant.findUnique({ where: { slug } });
    if (exists) throw Errors.conflict('Já existe um cliente usando este slug');

    const plan = await prisma.plan.findUnique({ where: { code: body.planCode } });
    if (!plan) throw Errors.notFound('Plano não encontrado');

    const passwordHash = await bcrypt.hash(body.ownerPassword, 10);
    const now = new Date();
    const periodDays =
      body.initialStatus === 'TRIALING' ? plan.trialDays : body.billingCycle === 'YEARLY' ? 365 : 30;
    const periodEnd = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);

    const created = await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: body.storeName.trim(),
          slug,
          phone: body.phone?.trim() || null,
          isActive: true,
          isOpen: true,
        },
      });

      await tx.tenantCounter.create({ data: { tenantId: tenant.id, lastOrderNumber: 0 } });

      const owner = await tx.user.create({
        data: {
          tenantId: tenant.id,
          name: body.ownerName.trim(),
          email: body.ownerEmail.toLowerCase().trim(),
          passwordHash,
          role: 'OWNER',
        },
      });

      const sub = await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          planId: plan.id,
          status: body.initialStatus,
          billingCycle: body.billingCycle,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
      });

      await tx.category.create({
        data: { tenantId: tenant.id, name: 'Destaques', station: 'CHAPA', sortOrder: 1 },
      });
      await tx.deliveryZone.create({
        data: {
          tenantId: tenant.id,
          name: 'Região Central',
          feeCents: 600,
          estimatedMinutes: 35,
          minOrderCents: 0,
        },
      });

      return { tenant, owner, sub };
    });

    return reply.status(201).send({
      id: created.tenant.id,
      name: created.tenant.name,
      slug: created.tenant.slug,
      ownerEmail: created.owner.email,
      planCode: plan.code,
      status: created.sub.status,
    });
  });

  /**
   * Atualiza status do sistema do cliente, plano, inadimplência e configurações gerais.
   */
  app.patch('/api/v1/master/tenants/:tenantId', { preHandler: [requireMasterAuth] }, async (request) => {
    const { tenantId } = request.params as { tenantId: string };
    const body = updateTenantMasterSchema.parse(request.body);

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { subscriptions: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    if (!tenant) throw Errors.notFound('Cliente/restaurante não encontrado');

    await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        ...(body.isOpen !== undefined ? { isOpen: body.isOpen } : {}),
        ...(body.maxCashierDiscountPct !== undefined
          ? { maxCashierDiscountPct: body.maxCashierDiscountPct }
          : {}),
        ...(body.autoPauseOutOfStock !== undefined
          ? { autoPauseOutOfStock: body.autoPauseOutOfStock }
          : {}),
        ...(body.cashbackPercent !== undefined ? { cashbackPercent: body.cashbackPercent } : {}),
        ...(body.minOrderCents !== undefined ? { minOrderCents: body.minOrderCents } : {}),
      },
    });

    if (body.planCode || body.billingCycle || body.subscriptionStatus || body.graceDays !== undefined) {
      const currentSub = tenant.subscriptions[0];
      const plan = body.planCode
        ? await prisma.plan.findUnique({ where: { code: body.planCode } })
        : null;
      if (body.planCode && !plan) throw Errors.notFound('Plano não encontrado');

      const now = new Date();
      const graceUntil =
        body.subscriptionStatus === 'PAST_DUE'
          ? new Date(now.getTime() + (body.graceDays ?? 0) * 24 * 60 * 60 * 1000)
          : body.subscriptionStatus === 'ACTIVE'
            ? null
            : undefined;

      if (currentSub) {
        await prisma.subscription.update({
          where: { id: currentSub.id },
          data: {
            ...(plan ? { planId: plan.id } : {}),
            ...(body.billingCycle ? { billingCycle: body.billingCycle } : {}),
            ...(body.subscriptionStatus ? { status: body.subscriptionStatus } : {}),
            ...(graceUntil !== undefined ? { graceUntil } : {}),
            ...(body.subscriptionStatus === 'ACTIVE'
              ? {
                  currentPeriodStart: now,
                  currentPeriodEnd: new Date(
                    now.getTime() +
                      ((body.billingCycle ?? currentSub.billingCycle) === 'YEARLY' ? 365 : 30) *
                        24 *
                        60 *
                        60 *
                        1000,
                  ),
                }
              : {}),
          },
        });
      } else if (plan) {
        await prisma.subscription.create({
          data: {
            tenantId,
            planId: plan.id,
            billingCycle: body.billingCycle ?? 'MONTHLY',
            status: body.subscriptionStatus ?? 'ACTIVE',
            currentPeriodStart: now,
            currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
            graceUntil: graceUntil ?? null,
          },
        });
      }
    }

    featureGateService.invalidate(tenantId);
    return { updated: true, tenantId };
  });

  /**
   * Libera ou bloqueia módulos/add-ons específicos para um cliente.
   */
  app.post(
    '/api/v1/master/tenants/:tenantId/features',
    { preHandler: [requireMasterAuth] },
    async (request) => {
      const { tenantId } = request.params as { tenantId: string };
      const body = toggleFeatureSchema.parse(request.body);

      const flag = await prisma.featureFlag.findUnique({ where: { key: body.featureKey } });
      if (!flag) throw Errors.notFound('Módulo não encontrado');

      await prisma.tenantFeatureOverride.upsert({
        where: { tenantId_featureId: { tenantId, featureId: flag.id } },
        update: {
          enabledBool: body.enabledBool,
          limitInt: body.limitInt ?? null,
          reason: body.reason,
        },
        create: {
          tenantId,
          featureId: flag.id,
          enabledBool: body.enabledBool,
          limitInt: body.limitInt ?? null,
          reason: body.reason,
        },
      });

      featureGateService.invalidate(tenantId);
      return {
        updated: true,
        entitlements: await featureGateService.getTenantEntitlements(tenantId),
      };
    },
  );

  /**
   * Lista todas as faturas de todos os clientes (controle de quem pagou e quem não pagou).
   */
  app.get('/api/v1/master/invoices', { preHandler: [requireMasterAuth] }, async (request) => {
    const query = request.query as { status?: string };
    const rows = await prisma.subscriptionInvoice.findMany({
      where: query.status && query.status !== 'ALL' ? { status: query.status as never } : {},
      include: {
        tenant: { select: { id: true, name: true, slug: true, isActive: true } },
        subscription: { include: { plan: { select: { code: true, name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });

    return rows.map((inv) => ({
      id: inv.id,
      tenantId: inv.tenantId,
      tenantName: inv.tenant.name,
      tenantSlug: inv.tenant.slug,
      tenantActive: inv.tenant.isActive,
      planCode: inv.subscription.plan.code,
      planName: inv.subscription.plan.name,
      amountCents: inv.amountCents,
      status: inv.status,
      dueDate: inv.dueDate.toISOString(),
      paidAt: inv.paidAt?.toISOString() ?? null,
      pixCopyPaste: inv.pixCopyPaste,
      createdAt: inv.createdAt.toISOString(),
    }));
  });

  /**
   * Gera nova cobrança Pix para um cliente específico.
   */
  app.post(
    '/api/v1/master/tenants/:tenantId/invoices',
    { preHandler: [requireMasterAuth] },
    async (request, reply) => {
      const { tenantId } = request.params as { tenantId: string };
      const body = createInvoiceSchema.parse(request.body ?? {});

      const sub = await prisma.subscription.findFirst({
        where: { tenantId },
        include: { plan: true, tenant: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      });
      if (!sub) throw Errors.notFound('Assinatura do cliente não encontrada');

      const amountCents =
        body.amountCents ??
        (sub.billingCycle === 'YEARLY' ? sub.plan.priceYearlyCents : sub.plan.priceMonthlyCents);
      const dueDate = new Date(Date.now() + body.dueDays * 24 * 60 * 60 * 1000);
      const idempotencyKey = `master_inv_${tenantId}_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;

      const pixProvider = getPixProvider();
      const charge = await pixProvider.createPixCharge({
        orderId: sub.id,
        orderNumber: Math.floor(Date.now() / 1000) % 100000,
        amountCents,
        description: `Mensalidade ${sub.plan.name} - ${sub.tenant.name}`,
        idempotencyKey,
        expiresAt: dueDate,
      });

      const invoice = await prisma.subscriptionInvoice.create({
        data: {
          tenantId,
          subscriptionId: sub.id,
          amountCents,
          status: 'PENDING',
          dueDate,
          providerRef: charge.externalId,
          pixCopyPaste: charge.pixCopyPaste,
          idempotencyKey,
        },
      });

      return reply.status(201).send(invoice);
    },
  );

  /**
   * Marca fatura como PAGA (ativa assinatura e libera sistema) ou FALHA/ATRASADA (bloqueia sistema).
   */
  app.patch(
    '/api/v1/master/invoices/:invoiceId',
    { preHandler: [requireMasterAuth] },
    async (request) => {
      const { invoiceId } = request.params as { invoiceId: string };
      const body = updateInvoiceStatusSchema.parse(request.body);

      const inv = await prisma.subscriptionInvoice.findUnique({
        where: { id: invoiceId },
        include: { subscription: true },
      });
      if (!inv) throw Errors.notFound('Fatura não encontrada');

      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.subscriptionInvoice.update({
          where: { id: inv.id },
          data: {
            status: body.status,
            paidAt: body.status === 'PAID' ? now : null,
          },
        });

        if (body.status === 'PAID') {
          const days = inv.subscription.billingCycle === 'YEARLY' ? 365 : 30;
          await tx.subscription.update({
            where: { id: inv.subscriptionId },
            data: {
              status: 'ACTIVE',
              currentPeriodStart: now,
              currentPeriodEnd: new Date(now.getTime() + days * 24 * 60 * 60 * 1000),
              graceUntil: null,
            },
          });
          await tx.tenant.update({
            where: { id: inv.tenantId },
            data: { isActive: true },
          });
        } else if (body.status === 'FAILED' || body.markTenantPastDue) {
          await tx.subscription.update({
            where: { id: inv.subscriptionId },
            data: {
              status: 'PAST_DUE',
              graceUntil: now, // bloqueia imediatamente escrita/PDV do cliente inadimplente
            },
          });
        }
      });

      featureGateService.invalidate(inv.tenantId);
      return { updated: true, invoiceId: inv.id, status: body.status };
    },
  );
}
