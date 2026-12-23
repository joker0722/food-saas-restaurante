import type { CouponType, Prisma } from '@prisma/client';
import { Errors } from '../../common/errors/app-error.js';

export function normalizePhone(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.replace(/\D/g, '').slice(-13);
}

export interface CouponCandidate {
  id: string;
  code: string;
  type: CouponType;
  value: number;
  minOrderCents: number;
  maxUses: number | null;
  usedCount: number;
  firstOrderOnly: boolean;
  expiresAt: Date | null;
  isActive: boolean;
}

export function evaluateCouponDiscount(params: {
  coupon: CouponCandidate;
  subtotalCents: number;
  deliveryFeeCents: number;
  customerPreviousOrdersCount: number;
  now?: Date;
}): { discountCents: number; freeDelivery: boolean; label: string } {
  const { coupon, subtotalCents, deliveryFeeCents, customerPreviousOrdersCount } = params;
  const now = params.now ?? new Date();

  if (!coupon.isActive) {
    throw Errors.conflict('Este cupom está inativo');
  }
  if (coupon.expiresAt && coupon.expiresAt.getTime() < now.getTime()) {
    throw Errors.conflict('Este cupom expirou');
  }
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
    throw Errors.conflict('Limite de usos deste cupom atingido');
  }
  if (subtotalCents < coupon.minOrderCents) {
    throw Errors.conflict(
      `Cupom válido para pedidos a partir de R$ ${(coupon.minOrderCents / 100).toFixed(2).replace('.', ',')}`
    );
  }
  if (coupon.firstOrderOnly && customerPreviousOrdersCount > 0) {
    throw Errors.conflict('Cupom exclusivo para primeira compra');
  }

  if (coupon.type === 'FREE_DELIVERY') {
    return {
      discountCents: deliveryFeeCents,
      freeDelivery: true,
      label: 'Frete Grátis aplicado',
    };
  }

  if (coupon.type === 'PERCENT') {
    const pct = Math.min(90, Math.max(1, coupon.value));
    const discountCents = Math.round((subtotalCents * pct) / 100);
    return {
      discountCents: Math.min(subtotalCents, discountCents),
      freeDelivery: false,
      label: `${pct}% de desconto`,
    };
  }

  // FIXED
  const discountCents = Math.min(subtotalCents, Math.max(0, coupon.value));
  return {
    discountCents,
    freeDelivery: false,
    label: `R$ ${(discountCents / 100).toFixed(2).replace('.', ',')} de desconto`,
  };
}

export async function creditCashbackTx(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    orderNumber: number;
    customerPhone?: string | null;
    customerName?: string | null;
    totalCents: number;
    cashbackPercent: number;
  }
): Promise<number> {
  const phone = normalizePhone(params.customerPhone);
  if (!phone || params.totalCents <= 0) return 0;

  const earnCents =
    params.cashbackPercent > 0
      ? Math.round((params.totalCents * Math.min(25, params.cashbackPercent)) / 100)
      : 0;

  const wallet = await tx.customerWallet.upsert({
    where: { tenantId_phone: { tenantId: params.tenantId, phone } },
    update: {
      name: params.customerName || undefined,
      balanceCents: { increment: earnCents },
      totalOrders: { increment: 1 },
      totalSpentCents: { increment: params.totalCents },
      lastOrderAt: new Date(),
    },
    create: {
      tenantId: params.tenantId,
      phone,
      name: params.customerName ?? null,
      balanceCents: earnCents,
      totalOrders: 1,
      totalSpentCents: params.totalCents,
      lastOrderAt: new Date(),
    },
  });

  if (earnCents > 0) {
    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        orderId: params.orderId,
        type: 'EARN',
        amountCents: earnCents,
        note: `Cashback ${params.cashbackPercent}% pedido #${params.orderNumber}`,
      },
    });
  }

  return earnCents;
}
