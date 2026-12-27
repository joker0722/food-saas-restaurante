import {getPixProvider} from '../payments/pix.provider.js';
import {current} from '../loyalty/cards.js';
import { checkoutCard,postRewards,reverseRewards,issueCard } from '../loyalty/cards.js';
import { requirePermission, checkCustomer } from '../../common/middleware/permissions.js';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { requireActiveSubscriptionWrite } from '../../common/middleware/feature-gate.middleware.js';
import { recordAuditLog } from '../../common/security/audit.service.js';
import { realtimeBus } from '../../common/realtime/event-bus.js';
import { featureGateService } from '../saas/feature-gate.service.js';
import { orderService } from '../orders/order.service.js';
import { Errors } from '../../common/errors/app-error.js';

const createTableSchema = z.object({
  code: z.string().min(2).max(24),
  seats: z.number().int().min(1).max(30).default(4),
});

const transferTableSchema = z.object({
  targetTableId: z.string().min(1).max(64),
});

const closeBillSchema = z.object({
  payments: z
    .array(
      z.object({
        method: z.enum(['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH']),
        amountCents: z.number().int().positive(),
      })
    )
    .min(0)
    .max(10),
});

const publicTableOrderSchema = z.object({
  pin:z.string().max(8).optional(),redeemCashback:z.boolean().optional(),
  customerName: z.string().max(80).optional(),
  notes: z.string().max(240).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1).max(64),
        quantity: z.number().int().min(1).max(50),
        notes: z.string().max(160).optional(),
        modifierOptionIds: z.array(z.string().max(64)).max(30).default([]),
      })
    )
    .min(1)
    .max(40),
});

function getWebOrigin(): string {
  const first = env.CORS_ORIGIN.split(',')
    .map((s) => s.trim())
    .find((s) => s.startsWith('http'));
  return first ?? 'http://localhost:3000';
}

function generateQrToken(): string {
  return `tbl_${crypto.randomBytes(12).toString('hex')}`;
}

function formatMoneyBr(cents: number): string {
  return `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
}

function formatTableBillReceipt(params: {
  tenantName: string;
  tableCode: string;
  items: Array<{
    orderNumber: number;
    productName: string;
    quantity: number;
    unitPriceCents: number;
    modifiers: Array<{ name: string; priceCents: number }>;
  }>;
  openTotalCents: number;
  paidCents: number;
  balanceDueCents: number;
}): string {
  const hr = '------------------------------------------';
  const lines: string[] = [
    params.tenantName.toUpperCase(),
    `*** NOTINHA / CONTA DA ${params.tableCode} ***`,
    hr,
    `DATA: ${new Date().toLocaleString('pt-BR')}`,
    hr,
  ];

  for (const it of params.items) {
    lines.push(
      `${it.quantity}x ${it.productName} (#${it.orderNumber})  ${formatMoneyBr(
        it.unitPriceCents * it.quantity
      )}`
    );
    for (const m of it.modifiers) {
      lines.push(`   + ${m.name}${m.priceCents > 0 ? ` (${formatMoneyBr(m.priceCents)})` : ''}`);
    }
  }

  lines.push(hr);
  lines.push(`TOTAL CONSUMIDO:  ${formatMoneyBr(params.openTotalCents)}`);
  if (params.paidCents > 0) {
    lines.push(`JA PAGO:          -${formatMoneyBr(params.paidCents)}`);
  }
  lines.push(`SALDO A PAGAR:    ${formatMoneyBr(params.balanceDueCents)}`);
  lines.push(hr);
  lines.push('Documento sem valor fiscal — Conferencia');
  return lines.join('\n');
}

async function ensureQrTokenForTable(table: { id: string; qrToken: string | null }): Promise<string> {
  if (table.qrToken) return table.qrToken;
  const token = generateQrToken();
  await prisma.diningTable.update({
    where: { id: table.id },
    data: { qrToken: token },
  });
  return token;
}

const qrDataUrlCache = new Map<string, string>();

async function buildQrDataUrl(qrUrl: string): Promise<string> {
  const cached = qrDataUrlCache.get(qrUrl);
  if (cached) return cached;
  const dataUrl = await QRCode.toDataURL(qrUrl, {
    width: 320,
    margin: 2,
    color: { dark: '#09090b', light: '#ffffff' },
  });
  if (qrDataUrlCache.size > 500) qrDataUrlCache.clear();
  qrDataUrlCache.set(qrUrl, dataUrl);
  return dataUrl;
}

export async function tablesRoutes(app: FastifyInstance) {
  // 1. Mapa de mesas em tempo real (Livre / Ocupada / Pediu a Conta + QR Code + Notinha)
  app.get('/api/v1/tables', { preHandler: [requireAuth, requirePermission('manage_tables_waiter')] }, async (request) => {
    const tenantId = request.auth!.tenantId;
    const [tenant, tables] = await Promise.all([
      prisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { name: true, slug: true },
      }),
      prisma.diningTable.findMany({
        where: { tenantId, isActive: true },
        orderBy: { code: 'asc' },
        include: {
          orders: {
            where: { status: { notIn: ['COMPLETED', 'CANCELED'] } },
            include: {
              items: {
                include: {
                  modifiers: { select: { name: true, priceCents: true, type: true } },
                },
              },
              payments: { select: { status: true, amountCents: true, method: true } },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
    ]);

    const webOrigin = getWebOrigin();

    return Promise.all(
      tables.map(async (t) => {
        const qrToken = await ensureQrTokenForTable(t);
        const qrUrl = `${webOrigin}/mesa/${qrToken}`;
        const qrCodeDataUrl = await buildQrDataUrl(qrUrl);

        const openTotalCents = t.orders.reduce((s, o) => s + o.totalCents, 0);
        const paidCents = t.orders.reduce(
          (s, o) =>
            s +
            o.payments
              .filter((p) => p.status === 'APPROVED')
              .reduce((ps, p) => ps + p.amountCents, 0),
          0
        );
        const balanceDueCents = Math.max(0, openTotalCents - paidCents);
        const openedAt = t.orders[0]?.createdAt.toISOString() ?? null;

        const items = t.orders.flatMap((o) =>
          o.items.map((it) => ({
            id: it.id,
            orderNumber: o.number,
            productName: it.productName,
            quantity: it.quantity,
            unitPriceCents: it.unitPriceCents,
            notes: it.notes,
            modifiers: it.modifiers,
          }))
        );

        let status: 'FREE' | 'OCCUPIED' | 'BILL_REQUESTED' | 'AWAITING_CLOSE' = 'FREE';
        if (t.orders.length > 0) {
          if (balanceDueCents === 0) status = 'AWAITING_CLOSE';
          else if (t.billRequestedAt) status = 'BILL_REQUESTED';
          else status = 'OCCUPIED';
        }

        return {
          id: t.id,
          code: t.code,
          seats: t.seats,
          qrToken,
          qrUrl,
          qrCodeDataUrl,
          status,
          billRequestedAt: t.billRequestedAt?.toISOString() ?? null,
          openOrdersCount: t.orders.length,
          openTotalCents,
          paidCents,
          balanceDueCents,
          openedAt,
          items,
          receiptText:
            items.length > 0
              ? formatTableBillReceipt({
                  tenantName: tenant.name,
                  tableCode: t.code,
                  items,
                  openTotalCents,
                  paidCents,
                  balanceDueCents,
                })
              : null,
        };
      })
    );
  });

  // 2. Criar nova mesa -> já gera automaticamente o QR Code exclusivo da mesa!
  app.post(
    '/api/v1/tables',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_tables_waiter'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request, reply) => {
      const body = createTableSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const [entitlements, activeTables] = await Promise.all([
        featureGateService.getTenantEntitlements(tenantId),
        prisma.diningTable.count({ where: { tenantId, isActive: true } }),
      ]);

      if (entitlements.limits.maxTables === 0 || activeTables >= entitlements.limits.maxTables) {
        throw Errors.forbidden(
          `Limite de mesas (${entitlements.limits.maxTables}) do plano ${entitlements.planName} atingido`
        );
      }

      const qrToken = generateQrToken();
      const created = await prisma.diningTable.create({
        data: {
          tenantId,
          code: body.code.trim().toUpperCase(),
          seats: body.seats,
          qrToken,
        },
      });

      const qrUrl = `${getWebOrigin()}/mesa/${qrToken}`;
      const qrCodeDataUrl = await buildQrDataUrl(qrUrl);

      return reply.status(201).send({
        ...created,
        qrUrl,
        qrCodeDataUrl,
      });
    }
  );

  // 3. Solicitar fechamento/pré-conta da mesa (pelo garçom/caixa)
  app.post(
    '/api/v1/tables/:tableId/request-bill',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_tables_waiter'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request) => {
      const { tableId } = request.params as { tableId: string };
      const tenantId = request.auth!.tenantId;

      const table = await prisma.diningTable.findFirst({
        where: { id: tableId, tenantId, isActive: true },
      });
      if (!table) throw Errors.notFound('Mesa não encontrada');

      const now = new Date();
      await prisma.diningTable.update({
        where: { id: table.id },
        data: { billRequestedAt: now },
      });

      realtimeBus.publish({
        type: 'table.bill_requested',
        tenantId,
        data: { tableId: table.id, tableCode: table.code, requestedAt: now.toISOString() },
      });

      return { requested: true, tableCode: table.code, billRequestedAt: now.toISOString() };
    }
  );

  // 4. Transferência de mesa
  app.post(
    '/api/v1/tables/:tableId/transfer',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_tables_waiter'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request) => {
      const { tableId } = request.params as { tableId: string };
      const { targetTableId } = transferTableSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      if (tableId === targetTableId) {
        throw Errors.conflict('Selecione uma mesa de destino diferente');
      }

      const [source, target] = await Promise.all([
        prisma.diningTable.findFirst({ where: { id: tableId, tenantId, isActive: true } }),
        prisma.diningTable.findFirst({ where: { id: targetTableId, tenantId, isActive: true } }),
      ]);
      if (!source || !target) throw Errors.notFound('Mesa de origem ou destino inválida');

      const result = await prisma.order.updateMany({
        where: { tenantId, tableId: source.id, status: { notIn: ['COMPLETED', 'CANCELED'] } },
        data: { tableId: target.id },
      });

      await prisma.diningTable.update({
        where: { id: source.id },
        data: { billRequestedAt: null },
      });

      await recordAuditLog({
        tenantId,
        userId: request.auth!.userId,
        userName: request.auth!.name,
        userRole: request.auth!.role,
        action: 'TABLE_TRANSFERRED',
        entityType: 'DiningTable',
        entityId: target.id,
        details: { from: source.code, to: target.code, ordersMoved: result.count },
        ipAddress: request.ip,
      });

      realtimeBus.publish({ type: 'order.updated', tenantId, data: { tableTransfer: true } });
      return { transferred: result.count, from: source.code, to: target.code };
    }
  );

  // 5. Fechamento e pagamento da conta da mesa (suporta pagamento dividido no Desktop e Celular)
  app.post(
    '/api/v1/tables/:tableId/close-bill',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_tables_waiter'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request) => {
      const { tableId } = request.params as { tableId: string };
      const body = closeBillSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const table = await prisma.diningTable.findFirst({
        where: { id: tableId, tenantId, isActive: true },
      });
      if (!table) throw Errors.notFound('Mesa não encontrada');

      const openOrders = await prisma.order.findMany({
        where: { tenantId, tableId: table.id, status: { notIn: ['COMPLETED', 'CANCELED'] } },
        include: { payments: true },
      });

      if (openOrders.length === 0) {
        throw Errors.conflict('Esta mesa não possui pedidos em aberto');
      }

      const openTotalCents = openOrders.reduce((s, o) => s + o.totalCents, 0);
      const alreadyPaidCents = openOrders.reduce(
        (s, o) =>
          s +
          o.payments
            .filter((p) => p.status === 'APPROVED')
            .reduce((ps, p) => ps + p.amountCents, 0),
        0
      );
      const balanceDue = Math.max(0, openTotalCents - alreadyPaidCents);
      const totalPaidNow = body.payments.reduce((s, p) => s + p.amountCents, 0);

      if (totalPaidNow < balanceDue) {
        throw Errors.conflict('Soma dos pagamentos é inferior ao saldo devedor da mesa');
      }

      const openCash = await prisma.cashRegister.findFirst({
        where: { tenantId, closedAt: null },
        orderBy: { openedAt: 'desc' },
      });

      const now = new Date();
      const receiptCode=await prisma.$transaction(async (tx) => {
        const primaryOrder = openOrders[0];
        for(const o of openOrders){
          const locked=await tx.order.update({where:{id:o.id,status:o.status,paidAt:o.paidAt},data:{updatedAt:now},include:{payments:true}});
          if(locked.payments.some(p=>p.method==='PIX'&&p.status==='PENDING'))throw Errors.conflict('Aguarde o pagamento ou vencimento do Pix.');
        }
        await tx.payment.deleteMany({
          where: { orderId: { in: openOrders.map((o) => o.id) }, status: 'PENDING' },
        });

        for (const p of body.payments) {
          await tx.payment.create({
            data: {
              tenantId,
              orderId: primaryOrder.id,
              provider: 'INTERNAL',
              method: p.method,
              amountCents: p.amountCents,
              status: 'APPROVED',
              paidAt: now,
              idempotencyKey: `tbl_${primaryOrder.id}_${p.method}_${crypto.randomUUID().slice(0, 8)}`,
            },
          });
        }

        const changed=await tx.order.updateMany({
          where: { tenantId,tableId:table.id,status:{notIn:['COMPLETED','CANCELED']}, id: { in: openOrders.map((o) => o.id) } },
          data: {
            status: 'COMPLETED',
            completedAt: now,
            paidAt: now,
            ...(openCash ? { cashRegisterId: openCash.id } : {}),
          },
        });

        await tx.diningTable.update({
          where: { id: table.id },
          data: { billRequestedAt: null },
        });
        if(changed.count!==openOrders.length)throw Errors.conflict('Conta alterada. Atualize a mesa.');
        const card=openOrders.some(o=>!o.loyaltyId)?await issueCard(tenantId,tx):null;
        for(const o of openOrders){
          if(!o.loyaltyId&&card)await tx.order.update({where:{id:o.id},data:{loyaltyId:card.wallet.id}});
          await postRewards(tx,{...o,loyaltyId:o.loyaltyId??card?.wallet.id??null});
        }
        return card?.key;
      });

      realtimeBus.publish({
        type: 'table.closed',
        tenantId,
        data: { tableId: table.id, tableCode: table.code, totalPaidCents: totalPaidNow },
      });
      realtimeBus.publish({ type: 'order.updated', tenantId, data: { tableClosed: table.id } });

      return {
        closed: true,receiptCode,
        tableCode: table.code,
        ordersClosed: openOrders.length,
        totalPaidCents: totalPaidNow,
        changeCents: Math.max(0, totalPaidNow - balanceDue),
      };
    }
  );

  // 5b. Garçom lança pedido ou pedido extra diretamente para a mesa (clientes sem celular)
  app.post(
    '/api/v1/tables/:tableId/orders',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_tables_waiter'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request, reply) => {
      const { tableId } = request.params as { tableId: string };
      const body = publicTableOrderSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const table = await prisma.diningTable.findFirst({
        where: { id: tableId, tenantId, isActive: true },
      });
      if (!table) throw Errors.notFound('Mesa não encontrada');

      const order = await orderService.createOrder({
        tenantId,
        channel: 'TABLE',
        tableId: table.id,
        customerName: body.customerName?.trim() || `${table.code} (Garçom: ${request.auth!.name})`,
        notes: body.notes,
        items: body.items.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          notes: it.notes,
          modifiers: it.modifierOptionIds.map((modifierOptionId) => ({ modifierOptionId })),
        })),
        payments: [{ method: 'CASH' }],
        isPaidAtCounter: false,
      });

      return reply.status(201).send(order);
    }
  );

  // 5c. Garçom retira/remove um item da comanda da mesa (e recalcula o total automaticamente!)
  app.delete(
    '/api/v1/tables/:tableId/items/:itemId',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_tables_waiter'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request) => {
      const { tableId, itemId } = request.params as { tableId: string; itemId: string };
      const tenantId = request.auth!.tenantId;

      const item = await prisma.orderItem.findFirst({
        where: {
          id: itemId,
          order: { tenantId, tableId, status: { notIn: ['COMPLETED', 'CANCELED'] } },
        },
        include: {
          order: { include: { items: true } },
        },
      });
      if (!item) throw Errors.notFound('Item não encontrado na comanda aberta desta mesa');

      const removedTotalCents = item.unitPriceCents * item.quantity;
      const remainingItems = item.order.items.filter((i) => i.id !== item.id);

      await prisma.$transaction(async (tx) => {
        const locked=await tx.order.update({where:{id:item.orderId,status:item.order.status,updatedAt:item.order.updatedAt},data:{updatedAt:new Date()},include:{payments:true}});
        if(locked.paidAt||locked.payments.some(p=>p.status==='APPROVED'||(p.method==='PIX'&&p.status==='PENDING')))throw Errors.conflict('Verifique o pagamento antes de retirar itens');
        if(remainingItems.length&&locked.discountCents>0)throw Errors.conflict('Para ajustar um pedido com desconto, cancele-o e lance novamente.');
        await tx.orderItem.delete({ where: { id: item.id } });

        if (remainingItems.length === 0) {
          if(locked.loyaltyId)await reverseRewards(tx,locked.id);
          await tx.payment.deleteMany({where:{orderId:locked.id,status:'PENDING'}});
          await tx.order.update({
            where: { id: item.orderId },
            data: {
              status: 'CANCELED',
              canceledAt: new Date(),
              cancelReason: `Item retirado pelo garçom (${request.auth!.name})`,
              subtotalCents: 0,
              totalCents: 0,
            },
          });
        } else {
          const newSubtotal = remainingItems.reduce(
            (s, it) => s + it.unitPriceCents * it.quantity,
            0
          );
          const newTotal = Math.max(0, newSubtotal - item.order.discountCents);
          await tx.payment.updateMany({where:{orderId:item.orderId,status:'PENDING'},data:{amountCents:newTotal}});
          await tx.order.update({
            where: { id: item.orderId },
            data: { subtotalCents: newSubtotal, totalCents: newTotal },
          });
        }
      });

      // Se não sobrou nenhum pedido aberto na mesa, limpa pedido de conta
      const stillOpen = await prisma.order.count({
        where: { tenantId, tableId, status: { notIn: ['COMPLETED', 'CANCELED'] } },
      });
      if (stillOpen === 0) {
        await prisma.diningTable.update({
          where: { id: tableId },
          data: { billRequestedAt: null },
        });
      }

      await recordAuditLog({
        tenantId,
        userId: request.auth!.userId,
        userName: request.auth!.name,
        userRole: request.auth!.role,
        action: 'TABLE_ITEM_REMOVED',
        entityType: 'OrderItem',
        entityId: item.id,
        details: {
          tableId,
          orderId: item.orderId,
          productName: item.productName,
          quantity: item.quantity,
          removedTotalCents,
        },
        ipAddress: request.ip,
      });

      realtimeBus.publish({ type: 'order.updated', tenantId, data: { tableItemRemoved: tableId } });
      return { removed: true, itemId: item.id, removedTotalCents };
    }
  );

  // =========================================================================
  // ROTAS PÚBLICAS DA MESA POR QR CODE (CLIENTE NA MESA — ZERO LOGIN!)
  // =========================================================================

  // 6. Carrega mesa, cardápio da loja e notinha/conta em aberto direto pelo QR Code
  app.get('/api/v1/public/table/:qrToken', async (request) => {
    const { qrToken } = request.params as { qrToken: string };
    const table = await prisma.diningTable.findFirst({
      where: { qrToken, isActive: true },
      include: {
        tenant: {
          select: {
            id: true,
            name: true,
            slug: true,
            isActive: true,
            isOpen: true,
            estimatedMinutesMin: true,
            estimatedMinutesMax: true,
          },
        },
        orders: {
          where: { status: { notIn: ['COMPLETED', 'CANCELED'] } },
          include: {
            items: {
              include: {
                modifiers: { select: { name: true, priceCents: true, type: true } },
              },
            },
            payments: {
              select: {
                id: true,
                status: true,
                amountCents: true,
                method: true,
                pixQrCode: true,
                pixCopyPaste: true,
                expiresAt: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!table || !table.tenant.isActive) {
      throw Errors.notFound('QR Code de mesa inválido ou mesa desativada');
    }
    await checkCustomer(table.tenantId, 'customer_table_qr');

    const categories = await prisma.category.findMany({
      where: { tenantId: table.tenantId, isActive: true },
      orderBy: { sortOrder: 'asc' },
      include: {
        products: {
          where: { isAvailable: true },
          orderBy: { createdAt: 'asc' },
          include: {
            modifierGroups: {
              include: {
                modifierGroup: {
                  include: { options: { where: { isAvailable: true }, orderBy: { priceCents: 'asc' } } },
                },
              },
            },
          },
        },
      },
    });

    const openTotalCents = table.orders.reduce((s, o) => s + o.totalCents, 0);
    const paidCents = table.orders.reduce(
      (s, o) =>
        s +
        o.payments
          .filter((p) => p.status === 'APPROVED')
          .reduce((ps, p) => ps + p.amountCents, 0),
      0
    );
    const balanceDueCents = Math.max(0, openTotalCents - paidCents);

    const items = table.orders.flatMap((o) =>
      o.items.map((it) => ({
        id: it.id,
        orderNumber: o.number,
        orderStatus: o.status,
        productName: it.productName,
        quantity: it.quantity,
        unitPriceCents: it.unitPriceCents,
        notes: it.notes,
        modifiers: it.modifiers,
      }))
    );

    const card=await current(request,table.tenantId);
    const own=table.orders.filter(o=>card&&o.loyaltyId===card.wallet.id);
    const pendingPix = own
      .flatMap((o) => o.payments)
      .find((p) => p.method === 'PIX' && p.status === 'PENDING' && p.pixCopyPaste);

    return {
      tenant: {
        name: table.tenant.name,
        slug: table.tenant.slug,
        isOpen: table.tenant.isOpen,
        estimatedMinutesMin: table.tenant.estimatedMinutesMin,
        estimatedMinutesMax: table.tenant.estimatedMinutesMax,
      },
      table: {
        code: table.code,
        seats: table.seats,
        billRequestedAt: table.billRequestedAt?.toISOString() ?? null,
      },
      bill: {
        openOrdersCount: table.orders.length,
        payable:own.filter(o=>!o.paidAt&&o.totalCents>0&&o.payments.some(p=>p.status==='PENDING'&&p.method==='CASH')).map(o=>({id:o.id,number:o.number,total:o.totalCents})),
        openTotalCents,
        paidCents,
        balanceDueCents,
        items,
        receiptText:
          items.length > 0
            ? formatTableBillReceipt({
                tenantName: table.tenant.name,
                tableCode: table.code,
                items,
                openTotalCents,
                paidCents,
                balanceDueCents,
              })
            : null,
        pendingPix: pendingPix
          ? {
              paymentId: pendingPix.id,
              amountCents: pendingPix.amountCents,
              pixQrCode: pendingPix.pixQrCode,
              pixCopyPaste: pendingPix.pixCopyPaste,
              expiresAt: pendingPix.expiresAt?.toISOString() ?? null,
            }
          : null,
      },
      categories: categories.map((cat) => ({
        id: cat.id,
        name: cat.name,
        station: cat.station,
        products: cat.products.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          imageUrl: p.imageUrl,
          priceCents: p.priceCents,
          isHighlight: p.isFeatured,
          modifierGroups: p.modifierGroups.map((mg) => mg.modifierGroup),
        })),
      })),
    };
  });

  // 7. Cliente na mesa faz pedido SEM LOGIN -> vai direto para a cozinha (KDS) vinculado à mesa!
  app.post(
    '/api/v1/public/table/:qrToken/orders',
    {
      config: { rateLimit: { max: 30, timeWindow: '5 minutes' } },
    },
    async (request, reply) => {
      const { qrToken } = request.params as { qrToken: string };
      const body = publicTableOrderSchema.parse(request.body);

      const table = await prisma.diningTable.findFirst({
        where: { qrToken, isActive: true },
        include: { tenant: { select: { id: true, isActive: true, isOpen: true } } },
      });
      if (!table || !table.tenant.isActive) {
        throw Errors.notFound('Mesa não encontrada');
      }
      await checkCustomer(table.tenantId, 'customer_table_qr');
      if (!table.tenant.isOpen) {
        throw Errors.conflict('A loja está fechada para novos pedidos no momento');
      }

      const order = await orderService.createOrder({
        tenantId: table.tenantId,
        loyaltyId:await checkoutCard(request,reply,table.tenantId,body.pin??""),redeemCashback:body.redeemCashback,
        channel: 'TABLE',
        tableId: table.id,
        customerName: body.customerName?.trim() || `Cliente ${table.code}`,
        notes: body.notes,
        items: body.items.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          notes: it.notes,
          modifiers: it.modifierOptionIds.map((modifierOptionId) => ({ modifierOptionId })),
        })),
        payments: [{ method: 'CASH' }], // Fica pendente na comanda da mesa para quitação no fechamento
        isPaidAtCounter: false,
      });

      return reply.status(201).send(order);
    }
  );

  // 8. Cliente na mesa clica "Pedir a Conta" (chama caixa/desktop em tempo real!)
  app.post(
    '/api/v1/public/table/:qrToken/request-bill',
    {
      config: { rateLimit: { max: 15, timeWindow: '5 minutes' } },
    },
    async (request) => {
      const { qrToken } = request.params as { qrToken: string };
      const table = await prisma.diningTable.findFirst({
        where: { qrToken, isActive: true },
      });
      if (!table) throw Errors.notFound('Mesa não encontrada');
      await checkCustomer(table.tenantId, 'customer_table_qr');

      const openCount = await prisma.order.count({
        where: { tenantId: table.tenantId, tableId: table.id, status: { notIn: ['COMPLETED', 'CANCELED'] } },
      });
      if (openCount === 0) {
        throw Errors.conflict('Ainda não há itens na conta desta mesa');
      }

      const now = new Date();
      await prisma.diningTable.update({
        where: { id: table.id },
        data: { billRequestedAt: now },
      });

      realtimeBus.publish({
        type: 'table.bill_requested',
        tenantId: table.tenantId,
        data: { tableId: table.id, tableCode: table.code, requestedAt: now.toISOString() },
      });

      return { requested: true, tableCode: table.code, billRequestedAt: now.toISOString() };
    }
  );

  app.post('/api/v1/public/table/:qrToken/pay-pix',{config:{rateLimit:{max:10,timeWindow:'10 minutes'}}},async req=>{
    const {qrToken}=req.params as {qrToken:string};
    const {id}=z.object({id:z.string().min(1)}).parse(req.body);
    const table=await prisma.diningTable.findFirstOrThrow({where:{qrToken,isActive:true,tenant:{isActive:true}}});
    await checkCustomer(table.tenantId,'customer_table_qr');
    const card=await current(req,table.tenantId);
    if(!card)throw Errors.unauthorized();
    return prisma.$transaction(async tx=>{
      const o=await tx.order.update({where:{id,tableId:table.id,tenantId:table.tenantId,loyaltyId:card.wallet.id,paidAt:null,status:{notIn:['COMPLETED','CANCELED']}},data:{updatedAt:new Date()},include:{payments:true}});
      const p=o.payments.find(p=>p.status==='PENDING'&&p.method==='CASH');
      if(!p||p.amountCents!==o.totalCents||!o.totalCents)throw Errors.conflict('Atualize a comanda');
      const charge=await getPixProvider().createPixCharge({orderId:o.id,orderNumber:o.number,amountCents:p.amountCents,idempotencyKey:p.idempotencyKey,description:'Mesa #'+o.number,expiresAt:new Date(Date.now()+env.PIX_EXPIRATION_MINUTES*60000)});
      await tx.payment.update({where:{id:p.id,status:'PENDING'},data:{method:'PIX',provider:charge.provider,externalId:charge.externalId,pixQrCode:charge.pixQrCode,pixCopyPaste:charge.pixCopyPaste,expiresAt:charge.expiresAt}});
      return {ok:true};
    },{timeout:12000});
  });

  app.post('/api/v1/public/table/:qrToken/simulate-pix-paid', async () => {
    throw Errors.forbidden(
      'Pagamento na mesa é realizado com o garçom ou no caixa. Clique em "Chamar Garçom / Pedir a Conta".'
    );
  });

  // =========================================================================
  // MODO SALÃO SEM PLAQUINHA NUMERADA (QR CODE ÚNICO — CLIENTE INFORMA Nº DA MESA AO FINALIZAR!)
  // =========================================================================

  // 10. Gera o QR Code Único do Salão para o admin (sem precisar de plaquinha por mesa)
  app.get('/api/v1/tables/salon-qr', { preHandler: [requireAuth, requirePermission('manage_tables_waiter')] }, async (request) => {
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: request.auth!.tenantId },
      select: { slug: true, name: true },
    });
    const salonUrl = `${getWebOrigin()}/${tenant.slug}/mesa`;
    const qrCodeDataUrl = await buildQrDataUrl(salonUrl);
    return { salonUrl, qrCodeDataUrl, tenantName: tenant.name };
  });

  // 11. Cardápio público do Salão (sem login e sem número fixo de mesa)
  app.get('/api/v1/public/:slug/salon-menu', async (request) => {
    const { slug } = request.params as { slug: string };
    const tenant = await prisma.tenant.findFirst({
      where: { slug: slug.toLowerCase().trim(), isActive: true },
      select: {
        id: true,
        name: true,
        slug: true,
        isOpen: true,
        estimatedMinutesMin: true,
        estimatedMinutesMax: true,
      },
    });
    if (!tenant) throw Errors.notFound('Restaurante não encontrado');
    await checkCustomer(tenant.id, 'customer_table_qr');

    const [categories, tables] = await Promise.all([
      prisma.category.findMany({
        where: { tenantId: tenant.id, isActive: true },
        orderBy: { sortOrder: 'asc' },
        include: {
          products: {
            where: { isAvailable: true },
            orderBy: { createdAt: 'asc' },
            include: {
              modifierGroups: {
                include: {
                  modifierGroup: {
                    include: {
                      options: { where: { isAvailable: true }, orderBy: { priceCents: 'asc' } },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      prisma.diningTable.findMany({
        where: { tenantId: tenant.id, isActive: true },
        orderBy: { code: 'asc' },
        select: { id: true, code: true, seats: true },
      }),
    ]);

    return {
      tenant,
      tables: tables.map(({ id, code, seats }) => ({ id, code, seats })),
      categories: categories.map((cat) => ({
        id: cat.id,
        name: cat.name,
        station: cat.station,
        products: cat.products.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          imageUrl: p.imageUrl,
          priceCents: p.priceCents,
          isHighlight: p.isFeatured,
          modifierGroups: p.modifierGroups.map((mg) => mg.modifierGroup),
        })),
      })),
    };
  });

  // 12. Finalizar pedido no Salão informando o número da mesa (sem login!)
  app.post(
    '/api/v1/public/:slug/salon-orders',
    { config: { rateLimit: { max: 30, timeWindow: '5 minutes' } } },
    async (request, reply) => {
      const { slug } = request.params as { slug: string };
      const salonOrderSchema = publicTableOrderSchema.extend({
        tableNumber: z.string().trim().min(1).max(24),
      });
      const body = salonOrderSchema.parse(request.body);

      const tenant = await prisma.tenant.findFirst({
        where: { slug: slug.toLowerCase().trim(), isActive: true },
      });
      if (!tenant) throw Errors.notFound('Restaurante não encontrado');
      await checkCustomer(tenant.id, 'customer_table_qr');
      if (!tenant.isOpen) throw Errors.conflict('A loja está fechada para novos pedidos');

      const rawNum = body.tableNumber.trim().toUpperCase();
      const tables = await prisma.diningTable.findMany({
        where: { tenantId: tenant.id, isActive: true },
      });
      const exact = tables.find(t => t.code.toUpperCase() === rawNum);
      const number = /^(?:MESA\s*)?0*(\d+)$/.exec(rawNum)?.[1];
      const matches = number ? tables.filter(t =>
        /^(?:MESA\s*)?0*(\d+)$/i.exec(t.code)?.[1] === number
      ) : [];
      const table = exact ?? (matches.length === 1 ? matches[0] : undefined);
      if (!table) throw Errors.notFound('Confira o número da mesa ou selecione uma das opções.');
      const qrToken = await ensureQrTokenForTable(table);
      const order = await orderService.createOrder({
        tenantId: tenant.id,
        loyaltyId:await checkoutCard(request,reply,tenant.id,body.pin??""),redeemCashback:body.redeemCashback,
        channel: 'TABLE',
        tableId: table.id,
        customerName: body.customerName?.trim() || `Cliente ${table.code}`,
        notes: body.notes,
        items: body.items.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          notes: it.notes,
          modifiers: it.modifierOptionIds.map((modifierOptionId) => ({ modifierOptionId })),
        })),
        payments: [{ method: 'CASH' }],
        isPaidAtCounter: false,
      });

      return reply.status(201).send({
        order,
        tableCode: table.code,
        qrToken,
      });
    }
  );

  // Fechamento financeiro de motoboys (diária + taxa por entrega)
  app.get(
    '/api/v1/couriers/settlement',
    { preHandler: [requireAuth, requirePermission('manage_tables_waiter')] },
    async (request) => {
      const tenantId = request.auth!.tenantId;
      const query = request.query as { days?: string };
      const days = Math.min(31, Math.max(1, Number(query.days ?? 1)));
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

      const couriers = await prisma.courier.findMany({
        where: { tenantId, isActive: true },
        include: {
          orders: {
            where: {
              status: { in: ['OUT_FOR_DELIVERY', 'COMPLETED'] },
              dispatchedAt: { gte: since },
            },
            select: { id: true, number: true, deliveryFeeCents: true, status: true, dispatchedAt: true },
          },
        },
        orderBy: { name: 'asc' },
      });

      return couriers.map((c) => {
        const deliveriesCount = c.orders.length;
        const routesPayoutCents = deliveriesCount * c.perRouteFeeCents;
        const dailyPayoutCents = deliveriesCount > 0 ? c.dailyFeeCents * days : 0;
        const totalPayoutCents = dailyPayoutCents + routesPayoutCents;
        const collectedDeliveryFeesCents = c.orders.reduce((s, o) => s + o.deliveryFeeCents, 0);

        return {
          courierId: c.id,
          name: c.name,
          phone: c.phone,
          vehicle: c.vehicle,
          dailyFeeCents: c.dailyFeeCents,
          perRouteFeeCents: c.perRouteFeeCents,
          deliveriesCount,
          dailyPayoutCents,
          routesPayoutCents,
          totalPayoutCents,
          collectedDeliveryFeesCents,
          netDeliveryBalanceCents: collectedDeliveryFeesCents - totalPayoutCents,
        };
      });
    }
  );
}
