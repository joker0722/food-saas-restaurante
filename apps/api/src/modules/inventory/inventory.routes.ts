import { requirePermission } from '../../common/middleware/permissions.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import {
  requireActiveSubscriptionWrite,
  requireFeature,
} from '../../common/middleware/feature-gate.middleware.js';
import { inventoryService } from './inventory.service.js';
import { recordAuditLog } from '../../common/security/audit.service.js';
import { Errors } from '../../common/errors/app-error.js';

const createIngredientSchema = z.object({
  name: z.string().min(2),
  unit: z.enum(['g', 'ml', 'un', 'kg', 'l']),
  stockQty: z.number().nonnegative(),
  minStockQty: z.number().nonnegative(),
  unitCostCents: z.number().int().nonnegative(),
});

const updateIngredientSchema = createIngredientSchema.partial();

const stockMovementSchema = z.object({
  ingredientId: z.string().min(1),
  type: z.enum(['IN', 'ADJUSTMENT', 'WASTE']),
  quantity: z.number().positive(),
  note: z.string().max(200).optional(),
});

const updateRecipeSchema = z.object({
  items: z
    .array(
      z.object({
        ingredientId: z.string().min(1).max(64),
        quantity: z.number().positive().max(100_000),
      })
    )
    .max(50),
});

export async function inventoryRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/inventory/ingredients',
    { preHandler: [requireAuth, requirePermission('manage_inventory', 'view_margins')] },
    async (request) => {
      const tenantId = request.auth!.tenantId;
      const ingredients = await prisma.ingredient.findMany({
        where: { tenantId },
        orderBy: { name: 'asc' },
      });

      return ingredients.map((i) => ({
        id: i.id,
        name: i.name,
        unit: i.unit,
        stockQty: Number(i.stockQty),
        minStockQty: Number(i.minStockQty),
        unitCostCents: i.unitCostCents,
        isLowStock: Number(i.stockQty) <= Number(i.minStockQty),
      }));
    }
  );

  app.post(
    '/api/v1/inventory/ingredients',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_inventory'),
        requireActiveSubscriptionWrite,
        requireFeature('inventory_recipe'),
      ],
    },
    async (request, reply) => {
      const body = createIngredientSchema.parse(request.body);
      const created = await prisma.ingredient.create({
        data: { tenantId: request.auth!.tenantId, ...body },
      });
      return reply.status(201).send(created);
    }
  );

  app.patch(
    '/api/v1/inventory/ingredients/:ingredientId',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_inventory'),
        requireActiveSubscriptionWrite,
        requireFeature('inventory_recipe'),
      ],
    },
    async (request) => {
      const { ingredientId } = request.params as { ingredientId: string };
      const body = updateIngredientSchema.parse(request.body);
      const existing = await prisma.ingredient.findFirst({
        where: { id: ingredientId, tenantId: request.auth!.tenantId },
      });
      if (!existing) throw Errors.notFound('Insumo não encontrado');

      const updated = await prisma.ingredient.update({
        where: { id: existing.id },
        data: body,
      });

      if (body.unitCostCents !== undefined && body.unitCostCents !== existing.unitCostCents) {
        await recordAuditLog({
          tenantId: request.auth!.tenantId,
          userId: request.auth!.userId,
          userName: request.auth!.name,
          userRole: request.auth!.role,
          action: 'INGREDIENT_COST_UPDATED',
          entityType: 'Ingredient',
          entityId: updated.id,
          details: {
            name: updated.name,
            fromCents: existing.unitCostCents,
            toCents: updated.unitCostCents,
          },
          ipAddress: request.ip,
        });
      }

      return {
        id: updated.id,
        name: updated.name,
        unit: updated.unit,
        stockQty: Number(updated.stockQty),
        minStockQty: Number(updated.minStockQty),
        unitCostCents: updated.unitCostCents,
        isLowStock: Number(updated.stockQty) <= Number(updated.minStockQty),
      };
    }
  );

  app.post(
    '/api/v1/inventory/movements',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_inventory'),
        requireActiveSubscriptionWrite,
        requireFeature('inventory_recipe'),
      ],
    },
    async (request, reply) => {
      const body = stockMovementSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const ingredient = await prisma.ingredient.findFirst({
        where: { id: body.ingredientId, tenantId },
      });
      if (!ingredient) throw Errors.notFound('Insumo não encontrado');

      const result = await prisma.$transaction(async (tx) => {
        const delta = body.type === 'WASTE' ? -body.quantity : body.quantity;
        const updatedIng = await tx.ingredient.update({
          where: { id: ingredient.id },
          data:
            body.type === 'ADJUSTMENT'
              ? { stockQty: body.quantity }
              : { stockQty: { increment: delta } },
        });

        const movement = await tx.stockMovement.create({
          data: {
            tenantId,
            ingredientId: ingredient.id,
            type: body.type,
            quantity: body.quantity,
            note: body.note,
          },
        });

        return { ingredient: updatedIng, movement };
      });

      return reply.status(201).send(result);
    }
  );

  app.put(
    '/api/v1/inventory/products/:productId/recipe',
    {
      preHandler: [
        requireAuth,
        requirePermission('manage_inventory'),
        requireActiveSubscriptionWrite,
        requireFeature('inventory_recipe'),
      ],
    },
    async (request) => {
      const { productId } = request.params as { productId: string };
      const body = updateRecipeSchema.parse(request.body);
      const tenantId = request.auth!.tenantId;

      const product = await prisma.product.findFirst({ where: { id: productId, tenantId } });
      if (!product) throw Errors.notFound('Produto não encontrado');

      // Previne IDOR cross-tenant: garante que TODOS os insumos pertencem ao tenant autenticado
      if (body.items.length > 0) {
        const uniqueIds = Array.from(new Set(body.items.map((it) => it.ingredientId)));
        const validCount = await prisma.ingredient.count({
          where: { tenantId, id: { in: uniqueIds } },
        });
        if (validCount !== uniqueIds.length) {
          throw Errors.forbidden('Um ou mais insumos não pertencem a este estabelecimento');
        }
      }

      await prisma.$transaction(async (tx) => {
        await tx.productRecipe.deleteMany({ where: { productId: product.id } });
        if (body.items.length > 0) {
          await tx.productRecipe.createMany({
            data: body.items.map((it) => ({
              productId: product.id,
              ingredientId: it.ingredientId,
              quantity: it.quantity,
            })),
          });
        }
      });

      return { updated: true, productId: product.id };
    }
  );

  app.get(
    '/api/v1/inventory/cmv',
    { preHandler: [requireAuth, requirePermission('manage_inventory'), requireFeature('cmv_alerts')] },
    async (request) => {
      const query = request.query as { minMargin?: string };
      const minMargin = query.minMargin ? Number(query.minMargin) : 55;
      return inventoryService.getCmvReport(request.auth!.tenantId, minMargin);
    }
  );
}
