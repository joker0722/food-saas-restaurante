export interface DreInput {
  grossRevenueCents: number;
  discountsCents: number;
  realCmvCents: number;
  variableExpensesCents: number;
  fixedExpensesCents: number;
  ordersCount: number;
}

export interface DreResult {
  grossRevenueCents: number;
  discountsCents: number;
  netRevenueCents: number;
  realCmvCents: number;
  grossProfitCents: number;
  variableExpensesCents: number;
  contributionMarginCents: number;
  contributionMarginPct: number;
  fixedExpensesCents: number;
  netProfitCents: number;
  netMarginPct: number;
  breakEvenRevenueCents: number;
  averageTicketCents: number;
  breakEvenOrders: number;
}

/**
 * Calcula DRE simplificada + Ponto de Equilíbrio (Break-Even) do estabelecimento.
 */
export function computeDreStatement(input: DreInput): DreResult {
  const netRevenueCents = Math.max(0, input.grossRevenueCents - input.discountsCents);
  const grossProfitCents = netRevenueCents - input.realCmvCents;
  const contributionMarginCents = grossProfitCents - input.variableExpensesCents;
  const contributionMarginPct =
    netRevenueCents > 0
      ? Number(((contributionMarginCents / netRevenueCents) * 100).toFixed(1))
      : 0;

  const netProfitCents = contributionMarginCents - input.fixedExpensesCents;
  const netMarginPct =
    netRevenueCents > 0 ? Number(((netProfitCents / netRevenueCents) * 100).toFixed(1)) : 0;

  const cmRatio = netRevenueCents > 0 ? contributionMarginCents / netRevenueCents : 0;
  const breakEvenRevenueCents =
    cmRatio > 0.05 ? Math.ceil(input.fixedExpensesCents / cmRatio) : 0;

  const averageTicketCents =
    input.ordersCount > 0 ? Math.round(netRevenueCents / input.ordersCount) : 0;
  const breakEvenOrders =
    averageTicketCents > 0 && breakEvenRevenueCents > 0
      ? Math.ceil(breakEvenRevenueCents / averageTicketCents)
      : 0;

  return {
    grossRevenueCents: input.grossRevenueCents,
    discountsCents: input.discountsCents,
    netRevenueCents,
    realCmvCents: input.realCmvCents,
    grossProfitCents,
    variableExpensesCents: input.variableExpensesCents,
    contributionMarginCents,
    contributionMarginPct,
    fixedExpensesCents: input.fixedExpensesCents,
    netProfitCents,
    netMarginPct,
    breakEvenRevenueCents,
    averageTicketCents,
    breakEvenOrders,
  };
}

export interface AbcItem {
  productId: string;
  productName: string;
  quantitySold: number;
  revenueCents: number;
  revenueSharePct: number;
  cumulativeSharePct: number;
  abcClass: 'A' | 'B' | 'C';
}

/**
 * Classificação Curva ABC (Pareto):
 * A = até 80% do faturamento acumulado | B = 80% a 95% | C = últimos 5%.
 */
export function computeAbcCurve(
  items: Array<{ productId: string; productName: string; quantitySold: number; revenueCents: number }>
): AbcItem[] {
  const sorted = [...items].sort((a, b) => b.revenueCents - a.revenueCents);
  const totalRevenue = sorted.reduce((s, i) => s + i.revenueCents, 0);

  let cumulative = 0;
  return sorted.map((item, idx) => {
    const share = totalRevenue > 0 ? (item.revenueCents / totalRevenue) * 100 : 0;
    const prevCum = cumulative;
    cumulative += share;
    const abcClass: 'A' | 'B' | 'C' =
      idx === 0 || prevCum < 80 ? 'A' : prevCum < 95 ? 'B' : 'C';

    return {
      ...item,
      revenueSharePct: Number(share.toFixed(1)),
      cumulativeSharePct: Number(Math.min(100, cumulative).toFixed(1)),
      abcClass,
    };
  });
}

export interface ShoppingListItem {
  ingredientId: string;
  name: string;
  unit: string;
  stockQty: number;
  minStockQty: number;
  suggestedBuyQty: number;
  unitCostCents: number;
  estimatedCostCents: number;
}

export function computeShoppingList(
  ingredients: Array<{
    id: string;
    name: string;
    unit: string;
    stockQty: number;
    minStockQty: number;
    unitCostCents: number;
  }>
): { items: ShoppingListItem[]; totalEstimatedCostCents: number; whatsappText: string } {
  const items: ShoppingListItem[] = ingredients
    .filter((i) => i.stockQty <= i.minStockQty)
    .map((i) => {
      // Sugere repor até o dobro do estoque mínimo
      const target = Math.max(i.minStockQty * 2, i.minStockQty + 1);
      const suggestedBuyQty = Number(Math.max(1, target - i.stockQty).toFixed(2));
      const estimatedCostCents = Math.round(suggestedBuyQty * i.unitCostCents);
      return {
        ingredientId: i.id,
        name: i.name,
        unit: i.unit,
        stockQty: i.stockQty,
        minStockQty: i.minStockQty,
        suggestedBuyQty,
        unitCostCents: i.unitCostCents,
        estimatedCostCents,
      };
    });

  const totalEstimatedCostCents = items.reduce((s, i) => s + i.estimatedCostCents, 0);
  const lines = [
    '📦 *Lista de Compras (Reposição Automática)*',
    ...items.map(
      (i) =>
        `- ${i.name}: comprar ${i.suggestedBuyQty} ${i.unit} (atual: ${i.stockQty} ${i.unit}) ~ R$ ${(i.estimatedCostCents / 100).toFixed(2).replace('.', ',')}`
    ),
    `💰 Total estimado: R$ ${(totalEstimatedCostCents / 100).toFixed(2).replace('.', ',')}`,
  ];

  return {
    items,
    totalEstimatedCostCents,
    whatsappText: lines.join('\n'),
  };
}
