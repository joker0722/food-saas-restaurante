import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { Errors } from '../../common/errors/app-error.js';
import { getPixProvider } from './pix.provider.js';
import { paymentWebhookService } from './payment.service.js';

const simulatePixSchema = z.object({
  trackingToken: z.string().min(1).max(100),
  status: z.enum(['APPROVED', 'REJECTED', 'EXPIRED']).default('APPROVED'),
  eventId: z.string().max(120).optional(),
});

export function validateMercadoPagoSettlement(params: {
  mpStatus?: string;
  mpAmount?: number;
  mpExternalReference?: string;
  expectedAmountCents: number;
  expectedOrderId: string;
}): 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'REFUNDED' | 'IGNORE' {
  if (!params.mpStatus) return 'IGNORE';

  if (params.mpStatus === 'approved') {
    const paidCents =
      typeof params.mpAmount === 'number' ? Math.round(params.mpAmount * 100) : -1;
    if (paidCents !== params.expectedAmountCents) {
      throw Errors.forbidden('Divergência de valor no webhook do gateway');
    }
    if (params.mpExternalReference && params.mpExternalReference !== params.expectedOrderId) {
      throw Errors.forbidden('Divergência de referência do pedido no webhook');
    }
    return 'APPROVED';
  }
  if (params.mpStatus === 'rejected') return 'REJECTED';
  if (params.mpStatus === 'cancelled') return 'EXPIRED';
  if (params.mpStatus === 'refunded') return 'REFUNDED';
  return 'IGNORE';
}

export async function paymentsRoutes(app: FastifyInstance) {
  /**
   * Webhook oficial do Mercado Pago (fail-closed + HMAC x-signature + validação de valor/status).
   */
  app.post('/api/v1/webhooks/mercadopago', async (request, reply) => {
    const provider = getPixProvider();
    if (provider.name !== 'MERCADOPAGO' || !env.MERCADOPAGO_ACCESS_TOKEN) {
      throw Errors.forbidden('Webhook Mercado Pago desabilitado neste ambiente');
    }

    const body = (request.body ?? {}) as {
      id?: string | number;
      action?: string;
      type?: string;
      data?: { id?: string | number };
    };
    const dataId = String(body.data?.id ?? (request.query as Record<string, string>)['data.id'] ?? '');
    if (!dataId || !/^[a-zA-Z0-9_-]{1,64}$/.test(dataId)) {
      return reply.status(200).send({ ignored: true });
    }

    // Validação obrigatória de assinatura criptográfica (fail-closed)
    const valid = provider.verifyWebhookSignature(request.headers, dataId);
    if (!valid) {
      throw Errors.unauthorized('Assinatura x-signature inválida ou ausente');
    }

    const existingPayment = await prisma.payment.findUnique({
      where: { externalId: dataId },
      select: { id: true, orderId: true, amountCents: true },
    });
    if (!existingPayment) {
      return reply.status(200).send({ ignored: true });
    }

    // Consulta obrigatória da fonte oficial (nunca assume APPROVED por padrão)
    const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(dataId)}`, {
      headers: { Authorization: `Bearer ${env.MERCADOPAGO_ACCESS_TOKEN}` },
    });

    if (!mpRes.ok) {
      return reply.status(502).send({ error: 'GATEWAY_UNAVAILABLE', message: 'Falha ao validar pagamento no gateway' });
    }

    const mpData = (await mpRes.json()) as {
      status?: string;
      transaction_amount?: number;
      external_reference?: string;
    };

    const mappedStatus = validateMercadoPagoSettlement({
      mpStatus: mpData.status,
      mpAmount: mpData.transaction_amount,
      mpExternalReference: mpData.external_reference,
      expectedAmountCents: existingPayment.amountCents,
      expectedOrderId: existingPayment.orderId,
    });

    if (mappedStatus === 'IGNORE') {
      return reply.status(200).send({ ignored: true, mpStatus: mpData.status });
    }

    const eventId = `mp_${body.id ?? dataId}_${body.action ?? mappedStatus}`;
    const result = await paymentWebhookService.processPixWebhook({
      provider: 'MERCADOPAGO',
      eventId,
      externalPaymentId: dataId,
      newStatus: mappedStatus,
      rawPayload: body,
    });

    return reply.status(200).send(result);
  });

  /**
   * Simulador local de Webhook Pix (estritamente bloqueado em produção).
   */
  app.post(
    '/api/v1/dev/pix/:paymentId/simulate',
    {
      config: {
        rateLimit: { max: 30, timeWindow: '5 minutes' },
      },
    },
    async (request) => {
      if (env.NODE_ENV === 'production') {
        throw Errors.forbidden('Simulador Pix desabilitado em produção');
      }

      const { paymentId } = request.params as { paymentId: string };
      const body = simulatePixSchema.parse(request.body ?? {});

      const payment = await prisma.payment.findFirst({
        where: { id: paymentId, order: { trackingToken: body.trackingToken } },
      });
      if (!payment || !payment.externalId || payment.provider !== 'SIMULATOR') {
        throw Errors.notFound('Cobrança Pix simulada não encontrada');
      }

      const eventId =
        body.eventId ??
        `sim_${payment.externalId}_${body.status}_${crypto.randomUUID().slice(0, 6)}`;

      return paymentWebhookService.processPixWebhook({
        provider: 'SIMULATOR',
        eventId,
        externalPaymentId: payment.externalId,
        newStatus: body.status,
        rawPayload: { simulated: true, paymentId, status: body.status },
      });
    }
  );
}
