import { requirePermission } from '../../common/middleware/permissions.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { requireActiveSubscriptionWrite } from '../../common/middleware/feature-gate.middleware.js';
import { computeRecipeCmvCents } from '../inventory/inventory.service.js';
import {
  computeAbcCurve,
  computeDreStatement,
  computeShoppingList,
} from './finance.service.js';
import { Errors } from '../../common/errors/app-error.js';

const createExpenseSchema = z.object({
  category: z.string().min(2).max(60),
  description: z.string().min(2).max(160),
  type: z.enum(['FIXED', 'VARIABLE']).default('FIXED'),
  amountCents: z.number().int().positive(),
  dueDate: z.string(),
  isPaid: z.boolean().default(false),
});

export async function financeRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/finance/expenses',
    { preHandler: [requireAuth, requirePermission('manage_finance')] },
    async (request) => {
      return prisma.expense.findMany({
        where: { tenantId: request.auth!.tenantId },
        orderBy: { dueDate: 'desc' },
        take: 100,
      });
    }
  );

  app.post(
    '/api/v1/finance/expenses',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_finance'),
        requireActiveSubscriptionWrite,
      ],
    },
    async (request, reply) => {
      const body = createExpenseSchema.parse(request.body);
      const due = new Date(body.dueDate);
      const created = await prisma.expense.create({
        data: {
          tenantId: request.auth!.tenantId,
          category: body.category.trim(),
          description: body.description.trim(),
          type: body.type,
          amountCents: body.amountCents,
          dueDate: Number.isNaN(due.getTime()) ? new Date() : due,
          isPaid: body.isPaid,
          paidAt: body.isPaid ? new Date() : null,
        },
      });
      return reply.status(201).send(created);
    }
  );

  app.patch(
    '/api/v1/finance/expenses/:expenseId',
    { preHandler: [requireAuth, requirePermission('manage_finance')] },
    async (request) => {
      const { expenseId } = request.params as { expenseId: string };
      const { isPaid } = z.object({ isPaid: z.boolean() }).parse(request.body);
      const existing = await prisma.expense.findFirst({
        where: { id: expenseId, tenantId: request.auth!.tenantId },
      });
      if (!existing) throw Errors.notFound('Despesa não encontrada');
      return prisma.expense.update({
        where: { id: existing.id },
        data: { isPaid, paidAt: isPaid ? new Date() : null },
      });
    }
  );

  app.delete(
    '/api/v1/finance/expenses/:expenseId',
    { preHandler: [requireAuth, requirePermission('manage_finance')] },
    async (request) => {
      const { expenseId } = request.params as { expenseId: string };
      const existing = await prisma.expense.findFirst({
        where: { id: expenseId, tenantId: request.auth!.tenantId },
      });
      if (!existing) throw Errors.notFound('Despesa não encontrada');
      await prisma.expense.delete({ where: { id: existing.id } });
      return { deleted: true };
    }
  );

  // DRE Simplificada + Ponto de Equilíbrio (últimos 30 dias)
  app.get(
    '/api/v1/finance/dre',
    { preHandler: [requireAuth, requirePermission('manage_finance')] },
    async (request) => {
      const tenantId = request.auth!.tenantId;
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

      const [orders, expenses] = await Promise.all([
        prisma.order.findMany({
          where: {
            tenantId,
            createdAt: { gte: since },
            status: { notIn: ['CANCELED', 'PENDING_PAYMENT'] },
          },
          include: {
            items: {
              include: {
                product: {
                  include: { recipes: { include: { ingredient: true } } },
                },
              },
            },
          },
        }),
        prisma.expense.findMany({
          where: { tenantId, dueDate: { gte: since } },
        }),
      ]);

      const grossRevenueCents = orders.reduce((s, o) => s + o.subtotalCents + o.deliveryFeeCents, 0);
      const discountsCents = orders.reduce((s, o) => s + o.discountCents, 0);

      const products=new Map<string,{name:string,qty:number,cost:number,net:number,missing:boolean}>();
            let realCmvCents = 0;
      for (const ord of orders) {
        for (const it of ord.items) {
          const cost=computeRecipeCmvCents(it.product.recipes)*it.quantity;
          realCmvCents+=cost;
          const row=products.get(it.productId)??{name:it.productName,qty:0,cost:0,net:0,missing:!it.product.recipes.length};
          row.qty+=it.quantity;row.cost+=cost;
          row.net+=Math.round(it.unitPriceCents*it.quantity*(1-ord.discountCents/Math.max(1,ord.subtotalCents+ord.deliveryFeeCents)));
          products.set(it.productId,row);
        }
      }

      const fixedExpensesCents = expenses
        .filter((e) => e.type === 'FIXED')
        .reduce((s, e) => s + e.amountCents, 0);
      const variableExpensesCents = expenses
        .filter((e) => e.type === 'VARIABLE')
        .reduce((s, e) => s + e.amountCents, 0);

      return {
        periodDays: 30,products:[...products.values()].sort((a,b)=>(b.net-b.cost)-(a.net-a.cost)),
        ordersCount: orders.length,
        ...computeDreStatement({
          grossRevenueCents,
          discountsCents,
          realCmvCents,
          variableExpensesCents,
          fixedExpensesCents,
          ordersCount: orders.length,
        }),
      };
    }
  );

  // Curva ABC de Produtos vendidos
  app.get(
    '/api/v1/finance/abc',
    { preHandler: [requireAuth, requirePermission('manage_finance')] },
    async (request) => {
      const tenantId = request.auth!.tenantId;
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

      const items = await prisma.orderItem.findMany({
        where: {
          order: {
            tenantId,
            createdAt: { gte: since },
            status: { notIn: ['CANCELED', 'PENDING_PAYMENT'] },
          },
        },
        select: {
          productId: true,
          productName: true,
          quantity: true,
          unitPriceCents: true,
        },
      });

      const grouped = new Map<
        string,
        { productId: string; productName: string; quantitySold: number; revenueCents: number }
      >();

      for (const it of items) {
        const prev = grouped.get(it.productId) ?? {
          productId: it.productId,
          productName: it.productName,
          quantitySold: 0,
          revenueCents: 0,
        };
        prev.quantitySold += it.quantity;
        prev.revenueCents += it.unitPriceCents * it.quantity;
        grouped.set(it.productId, prev);
      }

      return computeAbcCurve(Array.from(grouped.values()));
    }
  );

  // Lista de Compras Automática (insumos abaixo do ponto de reposição)
  app.get(
    '/api/v1/finance/shopping-list',
    { preHandler: [requireAuth, requirePermission('manage_finance')] },
    async (request) => {
      const ingredients = await prisma.ingredient.findMany({
        where: { tenantId: request.auth!.tenantId },
        orderBy: { name: 'asc' },
      });

      return computeShoppingList(
        ingredients.map((i) => ({
          id: i.id,
          name: i.name,
          unit: i.unit,
          stockQty: Number(i.stockQty),
          minStockQty: Number(i.minStockQty),
          unitCostCents: i.unitCostCents,
        }))
      );
    }
  );
}
