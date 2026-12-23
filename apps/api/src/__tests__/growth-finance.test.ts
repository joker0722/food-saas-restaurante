import { describe, it, expect } from 'vitest';
import { evaluateCouponDiscount, normalizePhone } from '../modules/marketing/marketing.service.js';
import {
  computeAbcCurve,
  computeDreStatement,
  computeShoppingList,
} from '../modules/finance/finance.service.js';

describe('Módulos de Crescimento & Financeiro (Cupons, DRE, ABC e Compras)', () => {
  describe('1. Cupons Promocionais & Normalização de Telefone', () => {
    it('aplica desconto percentual, fixo e frete grátis e valida regras de restrição', () => {
      expect(normalizePhone('(11) 99999-8888')).toBe('11999998888');

      const pct = evaluateCouponDiscount({
        coupon: {
          id: 'c1',
          code: 'BEMVINDO10',
          type: 'PERCENT',
          value: 10,
          minOrderCents: 2500,
          maxUses: 100,
          usedCount: 5,
          firstOrderOnly: true,
          expiresAt: null,
          isActive: true,
        },
        subtotalCents: 5000,
        deliveryFeeCents: 600,
        customerPreviousOrdersCount: 0,
      });
      expect(pct.discountCents).toBe(500);

      // Bloqueia 2ª compra quando firstOrderOnly = true
      expect(() =>
        evaluateCouponDiscount({
          coupon: {
            id: 'c1',
            code: 'BEMVINDO10',
            type: 'PERCENT',
            value: 10,
            minOrderCents: 2500,
            maxUses: null,
            usedCount: 1,
            firstOrderOnly: true,
            expiresAt: null,
            isActive: true,
          },
          subtotalCents: 5000,
          deliveryFeeCents: 600,
          customerPreviousOrdersCount: 2,
        })
      ).toThrow(/primeira compra/);

      // Frete grátis
      const freeShip = evaluateCouponDiscount({
        coupon: {
          id: 'c2',
          code: 'FRETEGRATIS',
          type: 'FREE_DELIVERY',
          value: 0,
          minOrderCents: 4000,
          maxUses: null,
          usedCount: 0,
          firstOrderOnly: false,
          expiresAt: null,
          isActive: true,
        },
        subtotalCents: 4500,
        deliveryFeeCents: 900,
        customerPreviousOrdersCount: 3,
      });
      expect(freeShip.discountCents).toBe(900);
      expect(freeShip.freeDelivery).toBe(true);
    });
  });

  describe('2. DRE Simplificada & Ponto de Equilíbrio (Break-Even)', () => {
    it('calcula margem de contribuição, lucro líquido real e ponto de equilíbrio', () => {
      const dre = computeDreStatement({
        grossRevenueCents: 2_000_000, // R$ 20.000
        discountsCents: 100_000, // R$ 1.000
        realCmvCents: 665_000, // 35% de 19k
        variableExpensesCents: 190_000, // 10%
        fixedExpensesCents: 600_000, // R$ 6.000
        ordersCount: 380, // ticket ~R$ 50
      });

      expect(dre.netRevenueCents).toBe(1_900_000);
      expect(dre.contributionMarginCents).toBe(1_045_000); // 55%
      expect(dre.contributionMarginPct).toBe(55);
      expect(dre.netProfitCents).toBe(445_000); // R$ 4.450 lucro líquido
      expect(dre.breakEvenRevenueCents).toBe(Math.ceil(600_000 / 0.55));
      expect(dre.breakEvenOrders).toBeGreaterThan(200);
    });
  });

  describe('3. Curva ABC & Lista de Compras Automática', () => {
    it('classifica produtos em A, B e C por participação de faturamento', () => {
      const abc = computeAbcCurve([
        { productId: 'p1', productName: 'Double Smash', quantitySold: 200, revenueCents: 700_000 },
        { productId: 'p2', productName: 'Classic Smash', quantitySold: 80, revenueCents: 200_000 },
        { productId: 'p3', productName: 'Batata', quantitySold: 50, revenueCents: 75_000 },
        { productId: 'p4', productName: 'Água', quantitySold: 10, revenueCents: 25_000 },
      ]);

      expect(abc[0]).toMatchObject({ productName: 'Double Smash', abcClass: 'A' });
      expect(abc[1]).toMatchObject({ productName: 'Classic Smash', abcClass: 'A' });
      expect(abc[2]).toMatchObject({ productName: 'Batata', abcClass: 'B' });
      expect(abc[3]).toMatchObject({ productName: 'Água', abcClass: 'C' });
    });

    it('gera lista de compras apenas para insumos abaixo/no mínimo com texto pronto para WhatsApp', () => {
      const shop = computeShoppingList([
        { id: 'i1', name: 'Pão Brioche', unit: 'un', stockQty: 15, minStockQty: 20, unitCostCents: 180 },
        { id: 'i2', name: 'Blend 100g', unit: 'un', stockQty: 90, minStockQty: 25, unitCostCents: 420 },
      ]);

      expect(shop.items).toHaveLength(1);
      expect(shop.items[0].name).toBe('Pão Brioche');
      expect(shop.items[0].suggestedBuyQty).toBe(25); // 2*20 - 15 = 25
      expect(shop.totalEstimatedCostCents).toBe(25 * 180);
      expect(shop.whatsappText).toContain('Pão Brioche');
    });
  });
});
