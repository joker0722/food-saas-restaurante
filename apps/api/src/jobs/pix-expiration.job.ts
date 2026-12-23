import { reverseRewards } from '../modules/loyalty/cards.js';
import { prisma } from '../config/prisma.js';
import { realtimeBus } from '../common/realtime/event-bus.js';

/**
 * Job periódico que expira cobranças Pix vencidas e cancela os pedidos pendentes
 * para não poluir o painel operacional.
 */
export async function runPixExpirationSweep(): Promise<number> {
  const now = new Date();
  const expiredPayments = await prisma.payment.findMany({
    where: {
      method: 'PIX',
      status: 'PENDING',
      expiresAt: { lt: now },
    },
    include: {
      order: { select: { id: true, tenantId: true, status: true, trackingToken: true } },
    },
    take: 100,
  });

  let expiredCount = 0;

  for (const pay of expiredPayments) {
    await prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: pay.id,status:'PENDING' },
        data: { status: 'EXPIRED' },
      });

      if (pay.order.status === 'PENDING_PAYMENT') {
        await reverseRewards(tx,pay.orderId);
        await tx.order.update({
          where: { id: pay.orderId,status:'PENDING_PAYMENT' },
          data: {
            status: 'CANCELED',
            canceledAt: now,
            cancelReason: 'Pix expirado automaticamente',
          },
        });
      }
    });

    if(pay.order.status!=='PENDING_PAYMENT')continue;
    realtimeBus.publish({
      type: 'order.canceled',
      tenantId: pay.order.tenantId,
      orderId: pay.order.id,
      trackingToken: pay.order.trackingToken,
      data: { orderId: pay.order.id, status: 'CANCELED', reason: 'PIX_EXPIRED' },
    });

    expiredCount++;
  }

  return expiredCount;
}

export function startPixExpirationJob(intervalMs = 60_000): NodeJS.Timeout {
  return setInterval(() => {
    runPixExpirationSweep().catch((err) => {
      console.error('[pix-expiration-job] Erro ao expirar Pix:', err);
    });
  }, intervalMs);
}
