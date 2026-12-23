import type { PrismaClient, PaymentStatus } from '@prisma/client';
import { prisma as defaultPrisma } from '../../config/prisma.js';
import { realtimeBus } from '../../common/realtime/event-bus.js';
import { deductStockForOrderTx } from '../inventory/inventory.service.js';
import { postRewards,reverseRewards } from '../loyalty/cards.js';

export interface ProcessPixWebhookInput {
  provider: string;
  eventId: string;
  externalPaymentId: string;
  newStatus: 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'REFUNDED';
  rawPayload: unknown;
}

export interface ProcessPixWebhookResult {
  deduplicated: boolean;
  updated: boolean;
  orderId?: string;
  orderStatus?: string;
  stockDeductedCount?: number;
}

export class PaymentWebhookService {
  constructor(private readonly db: PrismaClient = defaultPrisma) {}

  /**
   * Processa confirmação/rejeição/expiração de Pix de forma idempotente e atômica.
   * Se o mesmo eventId chegar novamente, retorna deduplicated=true sem alterar estoque ou pedido.
   */
  async processPixWebhook(input: ProcessPixWebhookInput): Promise<ProcessPixWebhookResult> {
    const result = await this.db.$transaction(async (tx) => {
      const existingEvent = await tx.webhookEvent.findUnique({
        where: { eventId: input.eventId },
      });

      if (existingEvent?.processedAt) {
        return { deduplicated: true, updated: false };
      }

      const payment = await tx.payment.findUnique({
        where: { externalId: input.externalPaymentId },
        include: {
          order: {
            include: { tenant: { select: { autoPauseOutOfStock: true, cashbackPercent: true } } },
          },
        },
      });

      const webhookRow =
        existingEvent ??
        (await tx.webhookEvent.create({
          data: {
            tenantId: payment?.tenantId ?? null,
            provider: input.provider,
            eventId: input.eventId,
            payloadJson: input.rawPayload as object,
          },
        }));

      if (!payment) {
        await tx.webhookEvent.update({
          where: { id: webhookRow.id },
          data: { processedAt: new Date() },
        });
        return { deduplicated: false, updated: false };
      }

      const now = new Date();
      let orderStatus = payment.order.status;
      let stockDeductedCount = 0;

      if (input.newStatus === 'APPROVED') {
        if(payment.order.channel==='TABLE'&&payment.status==='PENDING'&&payment.order.status!=='CANCELED'){
          await tx.order.update({where:{id:payment.orderId,paidAt:null,status:{notIn:['CANCELED','COMPLETED']}},data:{paidAt:now}});
          await postRewards(tx,payment.order);
        }
        if (payment.status !== 'APPROVED') {
          await tx.payment.update({
            where: { id: payment.id,status:'PENDING' },
            data: { status: 'APPROVED', paidAt: now },
          });
        }

        // Só avança o pedido para PAID se ainda estiver em PENDING_PAYMENT
        if (payment.order.status === 'PENDING_PAYMENT') {
          await tx.order.update({
            where: { id: payment.orderId },
            data: { status: 'PAID', paidAt: now },
          });
          orderStatus = 'PAID';

          const stockRes = await deductStockForOrderTx(tx, {
            tenantId: payment.tenantId,
            orderId: payment.orderId,
            orderNumber: payment.order.number,
            autoPauseOutOfStock: payment.order.tenant.autoPauseOutOfStock,
          });
          stockDeductedCount = stockRes.deductedCount;

          await postRewards(tx,payment.order);
        }
      } else {
        if(payment.status==='APPROVED'&&input.newStatus!=='REFUNDED') {
          await tx.webhookEvent.update({where:{id:webhookRow.id},data:{processedAt:now}});
          return {deduplicated:false,updated:false};
        }
        if(input.newStatus==='REFUNDED'&&payment.order.loyaltyId)await reverseRewards(tx,payment.orderId);
        const mappedStatus: PaymentStatus = input.newStatus;
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: mappedStatus },
        });

        if (
          (input.newStatus === 'EXPIRED' || input.newStatus === 'REJECTED') &&
          payment.order.status === 'PENDING_PAYMENT'
        ) {
          await tx.order.update({
            where: { id: payment.orderId },
            data: {
              status: 'CANCELED',
              canceledAt: now,
              cancelReason:
                input.newStatus === 'EXPIRED'
                  ? 'Pix expirado automaticamente'
                  : 'Pagamento Pix rejeitado',
            },
          });
          orderStatus = 'CANCELED';
          if(payment.order.loyaltyId)await reverseRewards(tx,payment.orderId);
        }
      }

      await tx.webhookEvent.update({
        where: { id: webhookRow.id },
        data: { processedAt: now },
      });

      return {
        deduplicated: false,
        updated: true,
        tenantId: payment.tenantId,
        orderId: payment.orderId,
        orderNumber: payment.order.number,
        trackingToken: payment.order.trackingToken,
        orderStatus,
        stockDeductedCount,
      };
    });

    if (result.updated && 'tenantId' in result && result.tenantId) {
      realtimeBus.publish({
        type: result.orderStatus === 'PAID' ? 'order.paid' : 'order.updated',
        tenantId: result.tenantId,
        orderId: result.orderId,
        trackingToken: result.trackingToken,
        data: {
          orderId: result.orderId,
          orderNumber: result.orderNumber,
          status: result.orderStatus,
        },
      });
    }

    return {
      deduplicated: result.deduplicated,
      updated: result.updated,
      orderId: result.orderId,
      orderStatus: result.orderStatus,
      stockDeductedCount: result.stockDeductedCount,
    };
  }
}

export const paymentWebhookService = new PaymentWebhookService();
