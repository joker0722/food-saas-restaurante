import { Prisma, type PrismaClient } from '@prisma/client';
import { calculateCmvPercent, calculateMarginPercent } from '@food-saas/shared';
import { prisma as defaultPrisma } from '../../config/prisma.js';

export interface RecipeDeductionItem {
  ingredientId: string;
  quantity: number;
}

export interface ProductCmvSummary {
  productId: string;
  productName: string;
  priceCents: number;
  cmvCents: number;
  cmvPercent: number;
  marginPercent: number;
  lowMarginAlert: boolean;
}

/**
 * Calcula o custo total (CMV) em centavos a partir da ficha técnica de um produto.
 */
export function computeRecipeCmvCents(
  recipes: Array<{ quantity: number | Prisma.Decimal; ingredient: { unitCostCents: number } }>
): number {
  let total = 0;
  for (const r of recipes) {
    total += Number(r.quantity) * r.ingredient.unitCostCents;
  }
  return Math.round(total);
}

/**
 * Agrupa todos os insumos a baixar para um pedido (receita base dos produtos + adicionais vinculados).
 */
export function aggregateOrderIngredientDeductions(
  items: Array<{
    quantity: number;
    product: {
      recipes: Array<{ ingredientId: string; quantity: number | Prisma.Decimal }>;
    };
    modifiers: Array<{
      quantity: number;
      modifierOption: {
        ingredientId: string | null;
        ingredientQty: number | Prisma.Decimal | null;
      };
    }>;
  }>
): RecipeDeductionItem[] {
  const totals = new Map<string, number>();

  for (const item of items) {
    for (const rec of item.product.recipes) {
      const prev = totals.get(rec.ingredientId) ?? 0;
      totals.set(rec.ingredientId, prev + Number(rec.quantity) * item.quantity);
    }

    for (const mod of item.modifiers) {
      if (mod.modifierOption.ingredientId && mod.modifierOption.ingredientQty) {
        const prev = totals.get(mod.modifierOption.ingredientId) ?? 0;
        const delta = Number(mod.modifierOption.ingredientQty) * mod.quantity * item.quantity;
        totals.set(mod.modifierOption.ingredientId, prev + delta);
      }
    }
  }

  return Array.from(totals.entries()).map(([ingredientId, quantity]) => ({
    ingredientId,
    quantity: Number(quantity.toFixed(3)),
  }));
}

/**
 * Executa baixa atômica de estoque dentro de uma transação Prisma.
 * Retorna os IDs dos insumos que atingiram estoque mínimo ou zeraram.
 */
export async function deductStockForOrderTx(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    orderNumber: number;
    autoPauseOutOfStock?: boolean;
  }
): Promise<{ deductedCount: number; lowStockIngredientIds: string[] }> {
  const order = await tx.order.findFirst({
    where: { id: params.orderId, tenantId: params.tenantId },
    include: {
      items: {
        include: {
          product: { include: { recipes: true } },
          modifiers: { include: { modifierOption: true } },
        },
      },
    },
  });

  if (!order || order.stockDeducted) {
    return { deductedCount: 0, lowStockIngredientIds: [] };
  }

  const deductions = aggregateOrderIngredientDeductions(order.items);
  const lowStockIngredientIds: string[] = [];
  const zeroedIngredientIds: string[] = [];

  for (const d of deductions) {
    const updated = await tx.ingredient.update({
      where: { id: d.ingredientId },
      data: {
        stockQty: { decrement: d.quantity },
      },
    });

    await tx.stockMovement.create({
      data: {
        tenantId: params.tenantId,
        ingredientId: d.ingredientId,
        orderId: params.orderId,
        type: 'OUT_SALE',
        quantity: d.quantity,
        note: `Baixa automática pedido #${params.orderNumber}`,
      },
    });

    if (Number(updated.stockQty) <= Number(updated.minStockQty)) {
      lowStockIngredientIds.push(updated.id);
    }
    if (Number(updated.stockQty) <= 0) {
      zeroedIngredientIds.push(updated.id);
    }
  }

  await tx.order.update({
    where: { id: params.orderId },
    data: { stockDeducted: true },
  });

  if (params.autoPauseOutOfStock && zeroedIngredientIds.length > 0) {
    const affectedRecipes = await tx.productRecipe.findMany({
      where: { ingredientId: { in: zeroedIngredientIds } },
      select: { productId: true },
    });
    const productIds = Array.from(new Set(affectedRecipes.map((r) => r.productId)));
    if (productIds.length > 0) {
      await tx.product.updateMany({
        where: { id: { in: productIds }, tenantId: params.tenantId },
        data: { isAvailable: false },
      });
    }
  }

  return { deductedCount: deductions.length, lowStockIngredientIds };
}

export class InventoryService {
  constructor(private readonly db: PrismaClient = defaultPrisma) {}

  async getCmvReport(tenantId: string, minMarginAlertPct = 55): Promise<ProductCmvSummary[]> {
    const products = await this.db.product.findMany({
      where: { tenantId },
      include: {
        recipes: {
          include: { ingredient: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    return products.map((p) => {
      const cmvCents = computeRecipeCmvCents(p.recipes);
      const cmvPercent = calculateCmvPercent(p.priceCents, cmvCents);
      const marginPercent = calculateMarginPercent(p.priceCents, cmvCents);
      return {
        productId: p.id,
        productName: p.name,
        priceCents: p.priceCents,
        cmvCents,
        cmvPercent,
        marginPercent,
        lowMarginAlert: p.recipes.length > 0 && marginPercent < minMarginAlertPct,
      };
    });
  }
}

export const inventoryService = new InventoryService();
