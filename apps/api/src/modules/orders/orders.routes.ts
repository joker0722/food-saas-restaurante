import { OrderStatus as DbOrderStatus } from '@prisma/client';
import { issueCard,checkoutCard } from '../loyalty/cards.js';
import { requirePermission, checkCustomer, tenantPermissions } from '../../common/middleware/permissions.js';
import { courierFor } from '../courier-gps/identity.js';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import {
  requireAuth,
  requireSseAuth, ensureUserAndTenantActive,
} from '../../common/middleware/auth.middleware.js';
import { resolvePublicTenant } from '../../common/middleware/tenant-public.middleware.js';
import { requireActiveSubscriptionWrite } from '../../common/middleware/feature-gate.middleware.js';
import { realtimeBus } from '../../common/realtime/event-bus.js';
import { getAllowedCorsHeader } from '../../app.js';
import { verifyManagerPinForTenant } from '../auth/auth.routes.js';
import { recordAuditLog } from '../../common/security/audit.service.js';
import {
  ORDER_FULL_INCLUDE,
  orderService,
  serializeOrderForRole,restrictOrder,
  serializePublicOrder,
  validateRoleStatusTransition,
} from './order.service.js';
import { Errors } from '../../common/errors/app-error.js';

const orderItemSchema = z.object({
  productId: z.string().min(1).max(64),
  secondHalfProductId: z.string().min(1).max(64).optional(),
  quantity: z.number().int().positive().max(50),
  notes: z.string().max(120).optional(),
  modifiers: z
    .array(
      z.object({
        modifierOptionId: z.string().min(1).max(64),
        quantity: z.number().int().positive().max(10).default(1),
      })
    )
    .max(20)
    .optional(),
});

const paymentEntrySchema = z.object({
  method: z.enum(['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH']),
  amountCents: z.number().int().positive().max(50_000_000).optional(),
});

const publicOrderSchema = z.object({
  whatsappOptIn:z.boolean().optional(),
  channel: z.enum(['DELIVERY', 'PICKUP']).default('DELIVERY'),
  customerName: z.string().min(2).max(100),
  customerPhone: z.string().min(8).max(30),
  deliveryAddress: z.string().max(220).optional(),
  deliveryNeighborhood: z.string().max(100).optional(),
  deliveryZoneId: z.string().max(64).optional(),
  customerLat: z.number().min(-90).max(90).optional(),
  customerLng: z.number().min(-180).max(180).optional(),
  changeForCents: z.number().int().positive().max(10_000_000).optional(),
  couponCode: z.string().max(32).optional(),
  redeemCashback: z.boolean().default(false),
  notes: z.string().max(200).optional(),
  items: z.array(orderItemSchema).min(1).max(40),
  paymentMethod: z.enum(['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH']).default('PIX'),
});

const pdvOrderSchema = z.object({
  requestKey:z.string().uuid().optional(),guestRef:z.string().regex(/^[A-F0-9]{12}$/).optional(),cardKey:z.string().regex(/^[0-9a-f]{32}$/).optional(),
  channel: z.enum(['DELIVERY', 'PICKUP', 'COUNTER', 'TABLE']).default('COUNTER'),
  tableId: z.string().max(64).optional(),
  customerName: z.string().max(100).optional(),
  customerPhone: z.string().max(30).optional(),
  deliveryAddress: z.string().max(220).optional(),
  deliveryNeighborhood: z.string().max(100).optional(),
  deliveryZoneId: z.string().max(64).optional(),
  discountCents: z.number().int().nonnegative().max(10_000_000).default(0),
  managerPin: z.string().min(4).max(8).optional(),
  changeForCents: z.number().int().positive().max(10_000_000).optional(),
  couponCode: z.string().max(32).optional(),
  redeemCashback: z.boolean().default(false),
  notes: z.string().max(200).optional(),
  isPaidAtCounter: z.boolean().default(true),
  items: z.array(orderItemSchema).min(1).max(60),
  payments: z.array(paymentEntrySchema).min(1).max(10),
});

const transitionStatusSchema = z.object({
  status: z.enum([
    'PENDING_PAYMENT',
    'PAID',
    'IN_KITCHEN',
    'READY',
    'OUT_FOR_DELIVERY',
    'COMPLETED',
    'CANCELED',
  ]),
  courierId: z.string().max(64).optional(),
  cancelReason: z.string().max(200).optional(),
  managerPin: z.string().min(4).max(8).optional(),
});

const itemStatusSchema = z.object({
  stationStatus: z.enum(['PENDING', 'PREPARING', 'READY']),
});

const bumpStationSchema = z.object({
  station: z.enum(['CHAPA', 'FRITADEIRA', 'BEBIDAS', 'MONTAGEM']),
});

export async function ordersRoutes(app: FastifyInstance) {
  // 1. Checkout público do Cardápio Digital (rate-limited contra spam)
  app.post(
    '/api/v1/public/:slug/orders',
    {
      preHandler: [resolvePublicTenant, requireActiveSubscriptionWrite],
      config: {
        rateLimit: { max: 15, timeWindow: '10 minutes' },
      },
    },
    async (request, reply) => {
      await checkCustomer(request.publicTenantId!, 'customer_delivery');
      const body = publicOrderSchema.parse(request.body);
      const loyaltyId=await checkoutCard(request,reply,request.publicTenantId!);
      const order = await orderService.createOrder({
        loyaltyId,whatsappOptIn:body.whatsappOptIn,
        tenantId: request.publicTenantId!,
        channel: body.channel,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        deliveryAddress: body.deliveryAddress,
        deliveryNeighborhood: body.deliveryNeighborhood,
        deliveryZoneId: body.deliveryZoneId,
        customerLat: body.customerLat,
        customerLng: body.customerLng,
        changeForCents: body.changeForCents,
        couponCode: body.couponCode,
        redeemCashback: body.redeemCashback,
        notes: body.notes,
        isPaidAtCounter: false,
        isPublicCheckout: true,
        items: body.items,
        payments: [{ method: body.paymentMethod }],
      });

      return reply.status(201).send(order);
    }
  );

  // 2. Consulta pública de acompanhamento (PII mascarada)
  app.get('/api/v1/public/orders/track/:trackingToken', async (request) => {
    const { trackingToken } = request.params as { trackingToken: string };
    const order = await prisma.order.findUnique({
      where: { trackingToken },
      include: {
        ...ORDER_FULL_INCLUDE,
        tenant: { select: { name: true, slug: true } },
      },
    });
    if (!order) throw Errors.notFound('Pedido não encontrado');

    const dto = serializePublicOrder(order);
    if (order.status!=='OUT_FOR_DELIVERY'||!(await tenantPermissions(order.tenantId)).CUSTOMER.customer_track_gps) {
      dto.courierLat = dto.courierLng = null;
      dto.courierLocationUpdatedAt = null;
    }
    return {
      tenant: order.tenant,
      order: dto,
    };
  });

  // 3. SSE público para tela de acompanhamento (valida existência do token no banco)
  app.get('/api/v1/public/orders/track/:trackingToken/stream', async (request, reply) => {
    const { trackingToken } = request.params as { trackingToken: string };
    const exists = await prisma.order.findUnique({
      where: { trackingToken },
      select: { id: true },
    });
    if (!exists) {
      throw Errors.notFound('Pedido não encontrado');
    }

    const corsOrigin = getAllowedCorsHeader(request.headers.origin);
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin, Vary: 'Origin' } : {}),
    });

    const clientId = crypto.randomUUID();
    const unsubscribe = realtimeBus.subscribeTracking(trackingToken, { id: clientId, res: reply.raw });
    reply.raw.write(`event: connected\ndata: ${JSON.stringify({ trackingToken })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        reply.raw.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 25_000);

    request.raw.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });

    return reply;
  });

  // 4. SSE autenticado para PDV, KDS e Despacho (usa ticket efêmero de uso único)
  app.get('/api/v1/realtime/stream', { preHandler: [requireSseAuth, requirePermission('view_operations', 'view_kds', 'manage_cash_register')] }, async (request, reply) => {
    const tenantId = request.auth!.tenantId;
    const corsOrigin = getAllowedCorsHeader(request.headers.origin);
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      ...(corsOrigin
        ? {
            'Access-Control-Allow-Origin': corsOrigin,
            'Access-Control-Allow-Credentials': 'true',
            Vary: 'Origin',
          }
        : {}),
    });

    const clientId = crypto.randomUUID();
    const unsubscribe = realtimeBus.subscribeTenant(tenantId, { id: clientId, res: reply.raw });
    reply.raw.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const keepAlive = setInterval(async () => {
      try {
        request.auth=await ensureUserAndTenantActive(request.auth!);
        await requirePermission('view_operations','view_kds','manage_cash_register')(request);
        reply.raw.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);unsubscribe();reply.raw.end();
      }
    }, 25_000);

    request.raw.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });

    return reply;
  });

  // 5. Listagem de pedidos (princípio do menor privilégio por papel)
  app.get('/api/v1/orders', { preHandler: [requireAuth, requirePermission('view_operations', 'view_kds', 'manage_cash_register')] }, async (request) => {
    const tenantId = request.auth!.tenantId;
    const role = request.auth!.role;
    const query = z.object({status:z.string().max(180).optional(),limit:z.coerce.number().int().positive().max(200).optional()}).parse(request.query);
    const statusList = query.status ? z.array(z.nativeEnum(DbOrderStatus)).max(7).parse(query.status.split(',')) : undefined;
    const take=query.limit??50;

    const rows = await prisma.order.findMany({
      where: {
        tenantId,
        ...(statusList ? {status:{in: statusList}} : {}),
      },
      include: ORDER_FULL_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take,
    });

    const grants = role === 'OWNER' ? null : (await tenantPermissions(tenantId))[role];
    const kitchenOnly = grants && !grants.view_operations && !grants.manage_cash_register;
    return rows.map((r) => serializeOrderForRole(r, kitchenOnly ? 'KITCHEN' : role));
  });

  // 6. Criação de pedido via PDV (valida desconto > maxCashierDiscountPct no servidor com PIN!)
  app.post(
    '/api/v1/orders',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_cash_register'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request, reply) => {
      const body = pdvOrderSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;
      if(body.requestKey){
        const existing=await prisma.order.findUnique({where:{tenantId_requestKey:{tenantId,requestKey:body.requestKey}},include:ORDER_FULL_INCLUDE});
        if(existing)return reply.send(serializeOrderForRole(existing,request.auth!.role));
      }

      const [openRegister, tenant] = await Promise.all([
        prisma.cashRegister.findFirst({
          where: { tenantId, closedAt: null },
          orderBy: { openedAt: 'desc' },
        }),
        prisma.tenant.findUnique({
          where: { id: tenantId },
          select: { maxCashierDiscountPct: true },
        }),
      ]);

      if (!openRegister) {
        throw Errors.conflict('Abra o caixa antes de registrar vendas no PDV');
      }

      // Antifraude de desconto no servidor para CASHIER
      if (!['OWNER','MANAGER'].includes(request.auth!.role) && body.discountCents > 0) {
        const products = await prisma.product.findMany({
          where: { tenantId, id: { in: body.items.map((i) => i.productId) } },
          select: { id: true, priceCents: true },
        });
        const priceMap = new Map(products.map((p) => [p.id, p.priceCents]));
        const approxSubtotal = body.items.reduce(
          (acc, i) => acc + (priceMap.get(i.productId) ?? 0) * i.quantity,
          0
        );
        const maxPct = tenant?.maxCashierDiscountPct ?? 10;
        if (approxSubtotal > 0 && (body.discountCents / approxSubtotal) * 100 > maxPct) {
          if (!body.managerPin) {
            throw Errors.forbidden(
              `Desconto acima de ${maxPct}% exige PIN de Gerente/Dono validado no servidor`
            );
          }
          const approved = await verifyManagerPinForTenant(tenantId, body.managerPin);
          if (!approved) {
            throw Errors.forbidden('PIN de gerente/dono inválido para liberar desconto');
          }
          await recordAuditLog({
            tenantId,
            userId: request.auth!.userId,
            userName: request.auth!.name,
            userRole: request.auth!.role,
            action: 'DISCOUNT_PIN_APPROVED',
            entityType: 'Order',
            details: { discountCents: body.discountCents, approvedBy: approved.name },
            ipAddress: request.ip,
          });
        }
      }

      const previous=body.guestRef?await prisma.customerWallet.findFirst({where:{tenantId,guestRef:body.guestRef}}):null;
      if(body.guestRef&&!previous)throw Errors.notFound('Referência não encontrada nesta loja');
      if(body.redeemCashback)throw Errors.conflict('O resgate é feito pelo próprio cliente no cardápio');
      const card=previous?{wallet:previous,key:undefined}:await issueCard(tenantId,prisma,body.cardKey);
      const order = await orderService.createOrder({
        tenantId,loyaltyId:card.wallet.id,requestKey:body.requestKey,
        cashRegisterId: openRegister.id,
        channel: body.channel,
        tableId: body.tableId,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        deliveryAddress: body.deliveryAddress,
        deliveryNeighborhood: body.deliveryNeighborhood,
        deliveryZoneId: body.deliveryZoneId,
        discountCents: body.discountCents,
        changeForCents: body.changeForCents,
        couponCode: body.couponCode,
        redeemCashback: body.redeemCashback,
        notes: body.notes,
        isPaidAtCounter: body.isPaidAtCounter,
        items: body.items,
        payments: body.payments,
      });

      return reply.status(201).send({...order,receiptCode:card.key,guestRef:card.wallet.guestRef});
    }
  );

  // 7. Transição de status com RBAC estrito e PIN para cancelamento pós-pagamento
  app.patch(
    '/api/v1/orders/:orderId/status',
    {
      preHandler: [
        requireAuth,
        requirePermission('view_operations', 'view_kds', 'manage_cash_register', 'access_courier_app'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request) => {
      const { orderId } = request.params as { orderId: string };
      const body = transitionStatusSchema.parse(request.body);
      const role = request.auth!.role;
      const tenantId = request.auth!.tenantId;

      if (role !== 'OWNER') {
        const grants = (await tenantPermissions(tenantId))[role];
        if (!grants.view_operations && !grants.manage_cash_register) {
          if (grants.view_kds && ['IN_KITCHEN', 'READY'].includes(body.status)) {
            validateRoleStatusTransition('KITCHEN', body.status);
          } else if (grants.access_courier_app && body.status === 'COMPLETED') {
            const courier = await courierFor(request.auth!);
            const assigned = await prisma.order.findFirst({
              where: { id: orderId, tenantId, courierId: courier.id, status: 'OUT_FOR_DELIVERY', channel: 'DELIVERY' },
              select: { id: true },
            });
            if (!assigned) throw Errors.forbidden('Entrega não atribuída a você');
          } else throw Errors.forbidden('Seu perfil não pode alterar este pedido');
        }
      }

      if (body.status === 'CANCELED') {
        let approvedByName = request.auth!.name;
        if (role !== 'OWNER' && role !== 'MANAGER') {
          if (!body.managerPin) {
            throw Errors.forbidden('Cancelamento exige autorização (PIN) de Gerente/Dono');
          }
          const approved = await verifyManagerPinForTenant(tenantId, body.managerPin);
          if (!approved) {
            throw Errors.forbidden('PIN de gerente/dono inválido para cancelamento');
          }
          approvedByName = approved.name;
        }
        await recordAuditLog({
          tenantId,
          userId: request.auth!.userId,
          userName: request.auth!.name,
          userRole: role,
          action: 'ORDER_CANCELED',
          entityType: 'Order',
          entityId: orderId,
          details: { reason: body.cancelReason, approvedBy: approvedByName },
          ipAddress: request.ip,
        });
      }

      const updated=await orderService.transitionStatus(tenantId, orderId, body.status, {
        courierId: body.courierId,
        cancelReason: body.cancelReason,
      });
      if(role==='OWNER')return updated;
      const rights=(await tenantPermissions(tenantId))[role];
      return rights.view_operations||rights.manage_cash_register?updated:restrictOrder(updated,'KITCHEN');
    }
  );

  // 8. KDS: alternar status de um item específico
  app.patch(
    '/api/v1/orders/:orderId/items/:itemId/status',
    { preHandler: [requireAuth, requirePermission('view_kds')] },
    async (request) => {
      const { orderId, itemId } = request.params as { orderId: string; itemId: string };
      const body = itemStatusSchema.parse(request.body);
      return restrictOrder(await orderService.updateKdsItemStatus(
        request.auth!.tenantId,
        orderId,
        itemId,
        body.stationStatus
      ),'KITCHEN');
    }
  );

  // 9. KDS: concluir toda uma estação do card
  app.post(
    '/api/v1/orders/:orderId/kds-bump',
    { preHandler: [requireAuth, requirePermission('view_kds')] },
    async (request) => {
      const { orderId } = request.params as { orderId: string };
      const body = bumpStationSchema.parse(request.body);
      return restrictOrder(await orderService.bumpStation(request.auth!.tenantId, orderId, body.station),'KITCHEN');
    }
  );

  // 10. Relatório de gargalo operacional
  app.get(
    '/api/v1/orders/metrics/bottlenecks',
    { preHandler: [requireAuth, requirePermission('view_operations')] },
    async (request) => {
      return orderService.getBottleneckMetrics(request.auth!.tenantId);
    }
  );

  // 11. Série temporal e gráficos de operações (Últimos 7 dias, Picos por hora, Canais, Top Produtos)
  app.get(
    '/api/v1/orders/metrics/charts',
    { preHandler: [requireAuth, requirePermission('view_operations')] },
    async (request) => {
      const tenantId = request.auth!.tenantId;
      const now = new Date();
      const sevenDaysAgo = new Date(now);
      sevenDaysAgo.setHours(0, 0, 0, 0);
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

      const startOfToday = new Date(now);
      startOfToday.setHours(0, 0, 0, 0);

      const orders = await prisma.order.findMany({
        where: {
          tenantId,
          createdAt: { gte: sevenDaysAgo },
        },
        include: {
          items: { select: { productName: true, quantity: true, unitPriceCents: true } },
        },
        orderBy: { createdAt: 'asc' },
      });

      const dayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
      const dailyMap = new Map<
        string,
        { date: string; label: string; orders: number; revenueCents: number }
      >();
      for (let i = 0; i < 7; i++) {
        const d = new Date(sevenDaysAgo);
        d.setDate(sevenDaysAgo.getDate() + i);
        const key = d.toISOString().slice(0, 10);
        dailyMap.set(key, {
          date: key,
          label: `${dayNames[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}`,
          orders: 0,
          revenueCents: 0,
        });
      }

      const hourlyToday = Array.from({ length: 24 }, (_, h) => ({
        hour: h,
        label: `${String(h).padStart(2, '0')}h`,
        orders: 0,
        revenueCents: 0,
      }));

      const channelTotals: Record<string, { channel: string; orders: number; revenueCents: number }> = {
        DELIVERY: { channel: 'DELIVERY', orders: 0, revenueCents: 0 },
        PICKUP: { channel: 'PICKUP', orders: 0, revenueCents: 0 },
        COUNTER: { channel: 'COUNTER', orders: 0, revenueCents: 0 },
        TABLE: { channel: 'TABLE', orders: 0, revenueCents: 0 },
      };

      const statusCounts: Record<string, number> = {
        PENDING_PAYMENT: 0,
        PAID: 0,
        IN_KITCHEN: 0,
        READY: 0,
        OUT_FOR_DELIVERY: 0,
        COMPLETED: 0,
        CANCELED: 0,
      };

      const productMap = new Map<string, { name: string; quantity: number; revenueCents: number }>();

      for (const o of orders) {
        statusCounts[o.status] = (statusCounts[o.status] ?? 0) + 1;
        if (o.status === 'CANCELED') continue;

        const dayKey = o.createdAt.toISOString().slice(0, 10);
        const dayEntry = dailyMap.get(dayKey);
        if (dayEntry) {
          dayEntry.orders += 1;
          dayEntry.revenueCents += o.totalCents;
        }

        if (o.createdAt >= startOfToday) {
          const h = o.createdAt.getHours();
          hourlyToday[h].orders += 1;
          hourlyToday[h].revenueCents += o.totalCents;
        }

        const ch = channelTotals[o.channel] ?? { channel: o.channel, orders: 0, revenueCents: 0 };
        ch.orders += 1;
        ch.revenueCents += o.totalCents;
        channelTotals[o.channel] = ch;

        for (const it of o.items) {
          const prev = productMap.get(it.productName) ?? {
            name: it.productName,
            quantity: 0,
            revenueCents: 0,
          };
          prev.quantity += it.quantity;
          prev.revenueCents += it.unitPriceCents * it.quantity;
          productMap.set(it.productName, prev);
        }
      }

      const dailyLast7Days = Array.from(dailyMap.values()).map((d) => ({
        ...d,
        avgTicketCents: d.orders > 0 ? Math.round(d.revenueCents / d.orders) : 0,
      }));

      const topProducts = Array.from(productMap.values())
        .sort((a, b) => b.quantity - a.quantity)
        .slice(0, 6);

      return {
        dailyLast7Days,
        hourlyToday,
        byChannel: Object.values(channelTotals),
        byStatus: Object.entries(statusCounts).map(([status, count]) => ({ status, count })),
        topProducts,
      };
    }
  );
}
