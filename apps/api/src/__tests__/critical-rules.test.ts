import { describe, it, expect, vi } from 'vitest';
import {
  canTransitionOrderStatus,
  calculateMarginPercent,
  calculateCmvPercent,
  formatBRL,
} from '@food-saas/shared';
import {
  evaluateFeaturePrecedence,
  isSubscriptionWriteBlocked,
} from '../modules/saas/feature-gate.service.js';
import {
  aggregateOrderIngredientDeductions,
  computeRecipeCmvCents,
} from '../modules/inventory/inventory.service.js';
import { calculateExpectedCashCents } from '../modules/cash-register/cash-register.service.js';
import { PaymentWebhookService } from '../modules/payments/payment.service.js';

describe('Regras Críticas — Plataforma SaaS de Alimentação', () => {
  describe('1. Máquina de estados do pedido e dinheiro em centavos', () => {
    it('permite transições válidas e bloqueia retrocessos inválidos', () => {
      expect(canTransitionOrderStatus('PENDING_PAYMENT', 'PAID')).toBe(true);
      expect(canTransitionOrderStatus('PAID', 'IN_KITCHEN')).toBe(true);
      expect(canTransitionOrderStatus('IN_KITCHEN', 'READY')).toBe(true);
      expect(canTransitionOrderStatus('READY', 'OUT_FOR_DELIVERY')).toBe(true);
      expect(canTransitionOrderStatus('OUT_FOR_DELIVERY', 'COMPLETED')).toBe(true);

      // Cancelado ou concluído não podem reabrir
      expect(canTransitionOrderStatus('COMPLETED', 'IN_KITCHEN')).toBe(false);
      expect(canTransitionOrderStatus('CANCELED', 'PAID')).toBe(false);
      expect(canTransitionOrderStatus('PENDING_PAYMENT', 'READY')).toBe(false);
    });

    it('formata valores em centavos sem erro de ponto flutuante', () => {
      expect(formatBRL(3290)).toContain('32,90');
      expect(formatBRL(0)).toContain('0,00');
    });
  });

  describe('2. Ficha técnica, CMV e agregação de baixa de estoque (produto + adicionais)', () => {
    it('calcula CMV e margem corretamente para um Double Smash Cheddar', () => {
      // 2x blend (420) + 1x brioche (180) + 50g cheddar (6) + 30ml molho (2) = 840 + 180 + 300 + 60 = 1380 cents
      const cmv = computeRecipeCmvCents([
        { quantity: 2, ingredient: { unitCostCents: 420 } },
        { quantity: 1, ingredient: { unitCostCents: 180 } },
        { quantity: 50, ingredient: { unitCostCents: 6 } },
        { quantity: 30, ingredient: { unitCostCents: 2 } },
      ]);
      expect(cmv).toBe(1380);
      expect(calculateCmvPercent(3290, cmv)).toBeCloseTo(41.9, 1);
      expect(calculateMarginPercent(3290, cmv)).toBeCloseTo(58.1, 1);
    });

    it('agrega insumos da receita base e de adicionais pagos multiplicados pela quantidade', () => {
      const deductions = aggregateOrderIngredientDeductions([
        {
          quantity: 2,
          product: {
            recipes: [
              { ingredientId: 'blend', quantity: 2 },
              { ingredientId: 'cheddar', quantity: 30 },
            ],
          },
          modifiers: [
            {
              quantity: 1,
              modifierOption: { ingredientId: 'cheddar', ingredientQty: 30 },
            },
            {
              quantity: 1,
              modifierOption: { ingredientId: 'bacon', ingredientQty: 40 },
            },
          ],
        },
      ]);

      const byId = Object.fromEntries(deductions.map((d) => [d.ingredientId, d.quantity]));
      expect(byId.blend).toBe(4);
      expect(byId.cheddar).toBe(120); // (30 base + 30 extra) * 2 burgers
      expect(byId.bacon).toBe(80); // 40g * 2 burgers
    });
  });

  describe('3. Fechamento cego de caixa', () => {
    it('calcula o valor esperado somando abertura + vendas dinheiro + suprimentos - sangrias', () => {
      const res = calculateExpectedCashCents({
        openingCents: 20000, // R$ 200,00
        cashSalesCents: 45500, // R$ 455,00
        suppliesCents: 5000, // R$ 50,00
        withdrawalsCents: 10000, // R$ 100,00
      });

      expect(res.expectedCents).toBe(60500); // R$ 605,00
    });
  });

  describe('4. Precedência de Feature Flags SaaS e bloqueio por inadimplência', () => {
    it('aplica Override ativo > PlanFeature > Default e ignora Override expirado', () => {
      const now = new Date('2026-12-20T20:00:00Z');
      const flags = [
        { id: 'f1', key: 'kds_stations', defaultBool: false, defaultInt: null },
        { id: 'f2', key: 'thermal_printer', defaultBool: false, defaultInt: null },
        { id: 'f3', key: 'whatsapp_crm', defaultBool: false, defaultInt: null },
      ];
      const planFeatures = [{ featureId: 'f1', enabledBool: true, limitInt: null }];
      const overrides = [
        { featureId: 'f2', enabledBool: true, limitInt: 2, expiresAt: new Date('2027-01-01T00:00:00Z') },
        { featureId: 'f3', enabledBool: true, limitInt: null, expiresAt: new Date('2026-01-01T00:00:00Z') }, // expirado
      ];

      const resolved = evaluateFeaturePrecedence({ allFlags: flags, planFeatures, overrides, now });

      expect(resolved.kds_stations).toMatchObject({ enabled: true, source: 'PLAN' });
      expect(resolved.thermal_printer).toMatchObject({ enabled: true, limitInt: 2, source: 'OVERRIDE' });
      expect(resolved.whatsapp_crm).toMatchObject({ enabled: false, source: 'DEFAULT' });
    });

    it('bloqueia mutações somente quando PAST_DUE passa do graceUntil', () => {
      const now = new Date('2026-12-20T20:00:00Z');
      const futureGrace = new Date('2026-12-25T20:00:00Z');
      const pastGrace = new Date('2026-12-19T20:00:00Z');

      expect(isSubscriptionWriteBlocked('ACTIVE', null, now)).toBe(false);
      expect(isSubscriptionWriteBlocked('TRIALING', null, now)).toBe(false);
      expect(isSubscriptionWriteBlocked('PAST_DUE', futureGrace, now)).toBe(false);
      expect(isSubscriptionWriteBlocked('PAST_DUE', pastGrace, now)).toBe(true);
      expect(isSubscriptionWriteBlocked('EXPIRED', null, now)).toBe(true);
    });
  });

  describe('5. Idempotência de Webhook Pix + Baixa Única de Estoque', () => {
    it('deduplica entrega repetida do mesmo eventId e só baixa estoque uma vez', async () => {
      const processedEvents = new Map<string, { id: string; processedAt: Date | null }>();
      let orderStatus = 'PENDING_PAYMENT';
      let paymentStatus = 'PENDING';
      let stockDeducted = false;
      let stockUpdateCalls = 0;

      const mockTx = {
        webhookEvent: {
          findUnique: vi.fn(async ({ where }: { where: { eventId: string } }) =>
            processedEvents.get(where.eventId) ?? null
          ),
          create: vi.fn(async ({ data }: { data: { eventId: string } }) => {
            const row = { id: `evt_${data.eventId}`, processedAt: null };
            processedEvents.set(data.eventId, row);
            return row;
          }),
          update: vi.fn(async ({ where, data }: { where: { id: string }; data: { processedAt: Date } }) => {
            for (const row of processedEvents.values()) {
              if (row.id === where.id) row.processedAt = data.processedAt;
            }
          }),
        },
        payment: {
          findUnique: vi.fn(async () => ({
            id: 'pay_1',
            tenantId: 'tenant_1',
            orderId: 'ord_1',
            status: paymentStatus,
            order: {
              id: 'ord_1',
              number: 101,
              status: orderStatus,
              trackingToken: 'trk_101',
              tenant: { autoPauseOutOfStock: false },
            },
          })),
          update: vi.fn(async ({ data }: { data: { status: string } }) => {
            paymentStatus = data.status;
          }),
        },
        order: {
          findFirst: vi.fn(async () => ({
            id: 'ord_1',
            tenantId: 'tenant_1',
            stockDeducted,
            items: [
              {
                quantity: 1,
                product: { recipes: [{ ingredientId: 'ing_blend', quantity: 2 }] },
                modifiers: [],
              },
            ],
          })),
          update: vi.fn(async ({ data }: { data: { status?: string; stockDeducted?: boolean } }) => {
            if (data.status) orderStatus = data.status;
            if (data.stockDeducted !== undefined) stockDeducted = data.stockDeducted;
          }),
        },
        ingredient: {
          update: vi.fn(async () => {
            stockUpdateCalls++;
            return { id: 'ing_blend', stockQty: 98, minStockQty: 20 };
          }),
        },
        stockMovement: {
          create: vi.fn(async () => ({})),
        },
      };

      const mockPrisma = {
        $transaction: vi.fn(async (cb: (tx: typeof mockTx) => Promise<unknown>) => cb(mockTx)),
      };

      const service = new PaymentWebhookService(mockPrisma as never);

      // 1ª entrega do webhook -> processa, marca PAID e baixa estoque
      const first = await service.processPixWebhook({
        provider: 'MERCADOPAGO',
        eventId: 'mp_evt_999',
        externalPaymentId: 'ext_pix_999',
        newStatus: 'APPROVED',
        rawPayload: { id: '999' },
      });

      expect(first.deduplicated).toBe(false);
      expect(first.updated).toBe(true);
      expect(first.orderStatus).toBe('PAID');
      expect(stockUpdateCalls).toBe(1);

      // 2ª entrega duplicada do mesmo webhook -> deduplica e NÃO mexe no estoque novamente
      const second = await service.processPixWebhook({
        provider: 'MERCADOPAGO',
        eventId: 'mp_evt_999',
        externalPaymentId: 'ext_pix_999',
        newStatus: 'APPROVED',
        rawPayload: { id: '999' },
      });

      expect(second.deduplicated).toBe(true);
      expect(second.updated).toBe(false);
      expect(stockUpdateCalls).toBe(1);
    });
  });
});
