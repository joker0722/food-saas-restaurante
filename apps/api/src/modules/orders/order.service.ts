import { postRewards,reverseRewards } from '../loyalty/cards.js';
import crypto from 'node:crypto';
import type { OrderChannel, OrderStatus, Prisma, PrismaClient, StationItemStatus, UserRole } from '@prisma/client';
import {
  canTransitionOrderStatus,
  type KdsStation,
  type OrderDTO,
  type PaymentMethod,
} from '@food-saas/shared';
import { prisma as defaultPrisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { Errors } from '../../common/errors/app-error.js';
import { realtimeBus } from '../../common/realtime/event-bus.js';
import { deductStockForOrderTx } from '../inventory/inventory.service.js';
import { getPixProvider } from '../payments/pix.provider.js';
import {

  evaluateCouponDiscount,
  normalizePhone,
} from '../marketing/marketing.service.js';

export interface CreateOrderItemInput {
  productId: string;
  secondHalfProductId?: string;
  quantity: number;
  notes?: string;
  modifiers?: Array<{ modifierOptionId: string; quantity?: number }>;
}

export interface CreateOrderPaymentInput {
  method: PaymentMethod;
  amountCents?: number;
}

export interface CreateOrderInput {
  tenantId: string;
  channel: OrderChannel;
  tableId?: string;
  cashRegisterId?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryNeighborhood?: string;
  deliveryZoneId?: string;
  customerLat?: number;
  customerLng?: number;
  discountCents?: number;
  couponCode?: string;
  redeemCashback?: boolean;
  loyaltyId?:string; requestKey?:string; whatsappOptIn?:boolean;
  changeForCents?: number;
  notes?: string;
  isPaidAtCounter?: boolean;
  isPublicCheckout?: boolean;
  items: CreateOrderItemInput[];
  payments: CreateOrderPaymentInput[];
}

export const ORDER_FULL_INCLUDE = {
  table: { select: { code: true } },
  courier: { select: { id: true, name: true } },
  items: {
    include: {
      modifiers: true,
    },
  },
  payments: true,
} satisfies Prisma.OrderInclude;

type FullOrderRow = Prisma.OrderGetPayload<{ include: typeof ORDER_FULL_INCLUDE }>;

function extractFirstName(name: string | null | undefined): string | null {
  if (!name) return null;
  const first = name.trim().split(/\s+/)[0];
  return first || null;
}

/**
 * Serialização completa para OWNER / MANAGER / CASHIER.
 */
export function serializeOrder(row: FullOrderRow): OrderDTO {
  return {
    id: row.id,
    tenantId: row.tenantId,
    number: row.number,
    trackingToken: row.trackingToken,
    channel: row.channel,
    status: row.status,
    tableCode: row.table?.code ?? null,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    deliveryAddress: row.deliveryAddress,
    deliveryNeighborhood: row.deliveryNeighborhood,
    customerLat: row.customerLat,
    customerLng: row.customerLng,
    courierLat: row.courierLat,
    courierLng: row.courierLng,
    courierLocationUpdatedAt: row.courierLocationUpdatedAt?.toISOString() ?? null,
    estimatedDeliveryMinutes: row.estimatedDeliveryMinutes,
    trafficBufferMinutes: row.trafficBufferMinutes,
    estimatedArrivalAt: row.estimatedArrivalAt?.toISOString() ?? null,
    courierId: row.courier?.id ?? null,
    courierName: row.courier?.name ?? null,
    subtotalCents: row.subtotalCents,
    deliveryFeeCents: row.deliveryFeeCents,
    discountCents: row.discountCents,
    totalCents: row.totalCents,
    changeForCents: row.changeForCents,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    paidAt: row.paidAt?.toISOString() ?? null,
    kitchenStartedAt: row.kitchenStartedAt?.toISOString() ?? null,
    readyAt: row.readyAt?.toISOString() ?? null,
    dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    items: row.items.map((it) => ({
      id: it.id,
      productId: it.productId,
      productName: it.productName,
      station: it.station as KdsStation,
      stationStatus: it.stationStatus,
      quantity: it.quantity,
      unitPriceCents: it.unitPriceCents,
      notes: it.notes,
      modifiers: it.modifiers.map((m) => ({
        id: m.id,
        modifierOptionId: m.modifierOptionId,
        name: m.name,
        type: m.type,
        priceCents: m.priceCents,
        quantity: m.quantity,
      })),
    })),
    payments: row.payments.map((p) => ({
      id: p.id,
      method: p.method as PaymentMethod,
      provider: p.provider,
      amountCents: p.amountCents,
      status: p.status,
      pixQrCode: p.pixQrCode,
      pixCopyPaste: p.pixCopyPaste,
      expiresAt: p.expiresAt?.toISOString() ?? null,
      paidAt: p.paidAt?.toISOString() ?? null,
    })),
  };
}

/**
 * Serialização sanitizada para link público de acompanhamento (/pedido/:trackingToken).
 * Protege PII do cliente: oculta telefone, endereço completo e tenantId interno.
 */
export function serializePublicOrder(row: FullOrderRow): OrderDTO {
  const full = serializeOrder(row);
  return {
    ...full,
    tenantId: '',
    customerName: extractFirstName(full.customerName),
    customerPhone: null,
    deliveryAddress: full.deliveryNeighborhood ? `Bairro ${full.deliveryNeighborhood}` : null,
    courierId: null,
    customerLat: null,
    customerLng: null,
    notes: null,
    items: full.items.map(item=>({...item,notes:null})),
  };
}

/**
 * Princípio do menor privilégio por papel de funcionário.
 */
export function serializeOrderForRole(row: FullOrderRow, role: UserRole): OrderDTO {
  return restrictOrder(serializeOrder(row),role);
}

export function restrictOrder(full:OrderDTO,role:UserRole):OrderDTO {
  if (role === 'KITCHEN') {
    return {
      ...full,
      customerName: extractFirstName(full.customerName),
      customerPhone: null,
      deliveryAddress: null,
      deliveryNeighborhood: null,
      trackingToken: '',
      customerLat:null, customerLng:null,
      courierId:null, courierName:null, courierLat:null, courierLng:null,
      courierLocationUpdatedAt:null,
      payments: [],
    };
  }
  return full;
}

/**
 * Validação pura de consistência financeira e antifraude de pagamentos no PDV.
 */
export function validateCounterPaymentsSum(params: {
  isPaidAtCounter: boolean;
  totalCents: number;
  payments: Array<{ amountCents?: number }>;
}): void {
  if (!params.isPaidAtCounter) return;
  const totalPaid = params.payments.reduce((acc, p) => acc + (p.amountCents ?? params.totalCents), 0);
  if (totalPaid < params.totalCents) {
    throw Errors.conflict(
      `Soma dos pagamentos (${totalPaid}¢) é menor que o total do pedido (${params.totalCents}¢)`
    );
  }
}

/**
 * Validação de permissões por papel nas transições de status da máquina de estados.
 */
export function validateRoleStatusTransition(role: UserRole, targetStatus: OrderStatus): void {
  if (role === 'OWNER' || role === 'MANAGER') return;
  if (role === 'KITCHEN' && !['IN_KITCHEN', 'READY'].includes(targetStatus)) {
    throw Errors.forbidden('Cozinha só pode mover pedidos para Na Cozinha ou Pronto');
  }
  if (role === 'COURIER' && targetStatus !== 'COMPLETED') {
    throw Errors.forbidden('Entregador só pode marcar entregas como Concluídas');
  }
}

export class OrderService {
  constructor(private readonly db: PrismaClient = defaultPrisma) {}

  async createOrder(input: CreateOrderInput): Promise<OrderDTO> {
    if (input.items.length === 0) {
      throw new Error('O pedido precisa conter pelo menos 1 item');
    }

    const tenant = await this.db.tenant.findUnique({
      where: { id: input.tenantId },
      select: {
        name: true,
        isOpen: true,
        isActive: true,
        minOrderCents: true,
        freeDeliveryMinCents: true,
        cashbackPercent: true,
        autoPauseOutOfStock: true,
      },
    });
    if (!tenant || !tenant.isActive) {
      throw Errors.notFound('Estabelecimento indisponível');
    }

    if (input.isPublicCheckout && !tenant.isOpen) {
      throw Errors.conflict('Este estabelecimento está fechado no momento');
    }

    // Valida pertencimento de tableId ao tenant (previne IDOR cross-tenant)
    if (input.tableId) {
      const table = await this.db.diningTable.findFirst({
        where: { id: input.tableId, tenantId: input.tenantId, isActive: true },
        select: { id: true },
      });
      if (!table) {
        throw Errors.notFound('Mesa inválida para esta unidade');
      }
    }

    const productIds = Array.from(
      new Set(
        input.items.flatMap((i) =>
          i.secondHalfProductId ? [i.productId, i.secondHalfProductId] : [i.productId]
        )
      )
    );
    const products = await this.db.product.findMany({
      where: { tenantId: input.tenantId, id: { in: productIds }, isAvailable: true },
      include: {
        category: true,
        modifierGroups: {
          include: {
            modifierGroup: {
              include: { options: true },
            },
          },
        },
      },
    });

    const productMap = new Map(products.map((p) => [p.id, p]));

    let subtotalCents = 0;
    const preparedItems: Array<{
      productId: string;
      productName: string;
      station: string;
      quantity: number;
      unitPriceCents: number;
      notes?: string;
      modifiers: Array<{
        modifierOptionId: string;
        name: string;
        type: 'REQUIRED_SINGLE' | 'EXTRA' | 'REMOVAL';
        priceCents: number;
        quantity: number;
      }>;
    }> = [];

    for (const item of input.items) {
      const product = productMap.get(item.productId);
      if (!product) {
        throw Errors.notFound(`Produto ${item.productId} indisponível ou não encontrado`);
      }

      const allowedOptions = new Map<
        string,
        {
          id: string;
          name: string;
          priceCents: number;
          type: 'REQUIRED_SINGLE' | 'EXTRA' | 'REMOVAL';
          groupId: string;
        }
      >();

      for (const pmg of product.modifierGroups) {
        for (const opt of pmg.modifierGroup.options) {
          if (opt.isAvailable) {
            allowedOptions.set(opt.id, {
              id: opt.id,
              name: opt.name,
              priceCents: opt.priceCents,
              type: pmg.modifierGroup.type,
              groupId: pmg.modifierGroup.id,
            });
          }
        }
      }

      const selectedByGroup = new Map<string, number>();
      const preparedModifiers: (typeof preparedItems)[number]['modifiers'] = [];

      // Suporte a Pizza Meio a Meio (cobra o maior valor entre as duas metades)
      let basePriceCents = product.priceCents;
      let displayProductName = product.name;
      if (item.secondHalfProductId && product.allowHalfAndHalf) {
        const secondHalf = productMap.get(item.secondHalfProductId);
        if (secondHalf && secondHalf.allowHalfAndHalf) {
          basePriceCents = Math.max(product.priceCents, secondHalf.priceCents);
          displayProductName = `1/2 ${product.name} + 1/2 ${secondHalf.name}`;
        }
      }

      let itemUnitTotal = basePriceCents;

      for (const mod of item.modifiers ?? []) {
        const opt = allowedOptions.get(mod.modifierOptionId);
        if (!opt) continue;
        const qty = Math.min(10, Math.max(1, mod.quantity ?? 1));
        selectedByGroup.set(opt.groupId, (selectedByGroup.get(opt.groupId) ?? 0) + qty);
        itemUnitTotal += opt.priceCents * qty;
        preparedModifiers.push({
          modifierOptionId: opt.id,
          name: opt.name,
          type: opt.type,
          priceCents: opt.priceCents,
          quantity: qty,
        });
      }

      for (const pmg of product.modifierGroups) {
        const g = pmg.modifierGroup;
        const count = selectedByGroup.get(g.id) ?? 0;
        if (count < g.minSelect) {
          throw Errors.conflict(`Selecione pelo menos ${g.minSelect} opção em "${g.name}" para ${product.name}`);
        }
        if (count > g.maxSelect) {
          throw Errors.conflict(`Máximo de ${g.maxSelect} opções em "${g.name}" para ${product.name}`);
        }
      }

      subtotalCents += itemUnitTotal * item.quantity;
      preparedItems.push({
        productId: product.id,
        productName: displayProductName,
        station: product.category.station,
        quantity: item.quantity,
        unitPriceCents: itemUnitTotal,
        notes: item.notes?.slice(0, 120),
        modifiers: preparedModifiers,
      });
    }

    let deliveryFeeCents = 0;
    let deliveryNeighborhood = input.deliveryNeighborhood;
    let zoneMinOrderCents = 0;

    if (input.channel === 'DELIVERY') {
      if (input.isPublicCheckout && (!input.deliveryAddress?.trim() || !input.deliveryZoneId)) {
        throw Errors.conflict('Informe endereço e região de entrega para pedidos Delivery');
      }
      if (input.deliveryZoneId) {
        const zone = await this.db.deliveryZone.findFirst({
          where: { id: input.deliveryZoneId, tenantId: input.tenantId, isActive: true },
        });
        if (!zone) throw Errors.notFound('Região de entrega inválida');
        deliveryFeeCents = zone.feeCents;
        zoneMinOrderCents = zone.minOrderCents;
        deliveryNeighborhood = deliveryNeighborhood ?? zone.name;
      }
    }

    if (input.isPublicCheckout) {
      const effectiveMin = Math.max(tenant.minOrderCents, zoneMinOrderCents);
      if (subtotalCents < effectiveMin) {
        throw Errors.conflict(
          `Pedido mínimo para esta entrega é de R$ ${(effectiveMin / 100).toFixed(2).replace('.', ',')}`
        );
      }
    }

    // Frete grátis automático acima de freeDeliveryMinCents
    if (
      input.channel === 'DELIVERY' &&
      tenant.freeDeliveryMinCents &&
      subtotalCents >= tenant.freeDeliveryMinCents
    ) {
      deliveryFeeCents = 0;
    }

    // Cupom de desconto & Resgate de Cashback
    let couponIdToIncrement: string | null = null;
    let couponMaxUses: number | null = null;
    let appliedCouponCode: string | null = null;
    let couponDiscountCents = 0;

    const existingWallet = input.loyaltyId ? await this.db.customerWallet.findFirst({where:{id:input.loyaltyId,tenantId:input.tenantId}}) : null;
    if(input.redeemCashback && (!existingWallet||existingWallet.balanceCents<=0))throw Errors.conflict('Confira seu cartão de cashback');

    if (input.couponCode?.trim()) {
      const code = input.couponCode.trim().toUpperCase();
      const coupon = await this.db.coupon.findUnique({
        where: { tenantId_code: { tenantId: input.tenantId, code } },
      });
      if (!coupon) throw Errors.notFound(`Cupom "${code}" não encontrado`);
      const evalRes = evaluateCouponDiscount({
        coupon,
        subtotalCents,
        deliveryFeeCents,
        customerPreviousOrdersCount: existingWallet?.totalOrders ?? 0,
      });
      couponDiscountCents = evalRes.discountCents;
      couponIdToIncrement = coupon.id;
      couponMaxUses = coupon.maxUses;
      appliedCouponCode = coupon.code;
    }

    let cashbackRedeemedCents = 0;
    if (input.redeemCashback && existingWallet && existingWallet.balanceCents > 0) {
      const maxRedeem = Math.max(0, subtotalCents + deliveryFeeCents - couponDiscountCents - (input.discountCents??0) - 1);
      cashbackRedeemedCents = Math.min(existingWallet.balanceCents, maxRedeem);
    }

    const manualDiscountCents = Math.min(subtotalCents, Math.max(0, input.discountCents ?? 0));
    const discountCents = Math.min(
      subtotalCents + deliveryFeeCents,
      manualDiscountCents + couponDiscountCents + cashbackRedeemedCents
    );
    const totalCents = Math.max(0, subtotalCents + deliveryFeeCents - discountCents);

    validateCounterPaymentsSum({
      isPaidAtCounter: Boolean(input.isPaidAtCounter),
      totalCents,
      payments: input.payments,
    });

    const hasOnlinePix = !input.isPaidAtCounter && input.payments.some((p) => p.method === 'PIX');
    let initialStatus: OrderStatus = 'PENDING_PAYMENT';
    if (input.isPaidAtCounter) {
      initialStatus = 'PAID';
    } else if (input.channel === 'TABLE' || !hasOnlinePix) {
      initialStatus = 'IN_KITCHEN';
    }

    const now = new Date();
    const secureTrackingToken = crypto.randomBytes(24).toString('base64url');

    const createdOrder = await this.db.$transaction(async (tx) => {
      const counter = await tx.tenantCounter.upsert({
        where: { tenantId: input.tenantId },
        update: { lastOrderNumber: { increment: 1 } },
        create: { tenantId: input.tenantId, lastOrderNumber: 1 },
      });

      const order = await tx.order.create({
        data: {
          loyaltyId:existingWallet?.id, requestKey:input.requestKey, whatsappOptIn:input.whatsappOptIn,
          tenantId: input.tenantId,
          tableId: input.tableId,
          cashRegisterId: input.cashRegisterId,
          number: counter.lastOrderNumber,
          trackingToken: secureTrackingToken,
          channel: input.channel,
          status: initialStatus,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          deliveryAddress: input.deliveryAddress,
          deliveryNeighborhood,
          customerLat: input.customerLat,
          customerLng: input.customerLng,
          subtotalCents,
          deliveryFeeCents,
          discountCents,
          couponCode: appliedCouponCode,
          cashbackRedeemedCents,
          totalCents,
          changeForCents: input.changeForCents,
          notes: input.notes?.slice(0, 200),
          paidAt: initialStatus === 'PAID' ? now : null,
          kitchenStartedAt: initialStatus === 'IN_KITCHEN' ? now : null,
          items: {
            create: preparedItems.map((it) => ({
              productId: it.productId,
              productName: it.productName,
              station: it.station,
              quantity: it.quantity,
              unitPriceCents: it.unitPriceCents,
              notes: it.notes,
              modifiers: {
                create: it.modifiers,
              },
            })),
          },
        },
        include: ORDER_FULL_INCLUDE,
      });

      const normalizedPayments =
        input.payments.length > 0
          ? input.payments
          : [{ method: 'CASH' as PaymentMethod, amountCents: totalCents }];

      for (const pay of normalizedPayments) {
        const amount = pay.amountCents ?? totalCents;
        const idempotencyKey = `pay_${order.id}_${pay.method}_${crypto.randomUUID().slice(0, 8)}`;

        await tx.payment.create({
          data: {
            tenantId: input.tenantId,
            orderId: order.id,
            provider: pay.method === 'PIX' && !input.isPaidAtCounter ? env.PIX_PROVIDER : 'INTERNAL',
            method: pay.method,
            amountCents: amount,
            status: input.isPaidAtCounter ? 'APPROVED' : 'PENDING',
            paidAt: input.isPaidAtCounter ? now : null,
            idempotencyKey,
          },
        });
      }

      // Incremento condicional atômico (evita TOCTOU race condition em maxUses)
      if (couponIdToIncrement) {
        const updatedCoupon = await tx.coupon.updateMany({
          where: {
            id: couponIdToIncrement,
            isActive: true,
            ...(couponMaxUses !== null ? { usedCount: { lt: couponMaxUses } } : {}),
          },
          data: { usedCount: { increment: 1 } },
        });
        if (updatedCoupon.count === 0) {
          throw Errors.conflict('Limite de usos deste cupom foi atingido');
        }
      }

      // Débito condicional atômico de cashback (evita double-spend / saldo negativo concorrente)
      if (cashbackRedeemedCents > 0 && existingWallet) {
        const debited = await tx.customerWallet.updateMany({
          where: {
            id: existingWallet.id,
            balanceCents: { gte: cashbackRedeemedCents },
          },
          data: { balanceCents: { decrement: cashbackRedeemedCents } },
        });
        if (debited.count === 0) {
          throw Errors.conflict('Saldo de cashback insuficiente para resgate simultâneo');
        }
        await tx.walletTransaction.create({
          data: {
            walletId: existingWallet.id,
            orderId: order.id,
            type: 'REDEEM',
            amountCents: -cashbackRedeemedCents,
            note: `Resgate no pedido #${order.number}`,
          },
        });
      }

      if (initialStatus === 'PAID' || initialStatus === 'IN_KITCHEN') {
        await deductStockForOrderTx(tx, {
          tenantId: input.tenantId,
          orderId: order.id,
          orderNumber: order.number,
          autoPauseOutOfStock: tenant.autoPauseOutOfStock,
        });

        if(initialStatus==='PAID')await postRewards(tx,order);
      }

      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_FULL_INCLUDE,
      });
    });

    let finalOrder = createdOrder;
    const pendingPix = createdOrder.payments.find((p) => p.method === 'PIX' && p.status === 'PENDING');
    if (pendingPix) {
      const pixProvider = getPixProvider();
      const expiresAt = new Date(Date.now() + env.PIX_EXPIRATION_MINUTES * 60_000);
      const charge = await pixProvider.createPixCharge({
        orderId: createdOrder.id,
        orderNumber: createdOrder.number,
        amountCents: pendingPix.amountCents,
        description: `${tenant.name} #${createdOrder.number}`,
        payerName: createdOrder.customerName ?? undefined,
        idempotencyKey: pendingPix.idempotencyKey,
        expiresAt,
      });

      await this.db.payment.update({
        where: { id: pendingPix.id },
        data: {
          provider: charge.provider,
          externalId: charge.externalId,
          pixQrCode: charge.pixQrCode,
          pixCopyPaste: charge.pixCopyPaste,
          expiresAt: charge.expiresAt,
        },
      });

      finalOrder = await this.db.order.findUniqueOrThrow({
        where: { id: createdOrder.id },
        include: ORDER_FULL_INCLUDE,
      });
    }

    const dto = input.isPublicCheckout ? serializePublicOrder(finalOrder) : serializeOrder(finalOrder);

    realtimeBus.publish({
      type: initialStatus === 'PAID' ? 'order.paid' : 'order.created',
      tenantId: finalOrder.tenantId,
      orderId: finalOrder.id,
      trackingToken: finalOrder.trackingToken,
      data: { orderId: finalOrder.id, number: finalOrder.number, status: finalOrder.status },
    });

    return dto;
  }

  async transitionStatus(
    tenantId: string,
    orderId: string,
    targetStatus: OrderStatus,
    extra?: { courierId?: string; cancelReason?: string }
  ): Promise<OrderDTO> {
    const order = await this.db.order.findFirst({
      where: { id: orderId, tenantId },
    });

    if (!order) {
      throw Errors.notFound('Pedido não encontrado');
    }

    if (!canTransitionOrderStatus(order.status, targetStatus)) {
      throw Errors.conflict(`Transição inválida: ${order.status} → ${targetStatus}`);
    }

    const now = new Date();
    const data: Prisma.OrderUpdateInput = { status: targetStatus };
    if(targetStatus==='COMPLETED'||targetStatus==='CANCELED'){
      data.courierLat=null;data.courierLng=null;data.courierLocationUpdatedAt=null;
    }

    if (targetStatus === 'IN_KITCHEN' && !order.kitchenStartedAt) data.kitchenStartedAt = now;
    if (targetStatus === 'READY') data.readyAt = now;
    if (targetStatus === 'OUT_FOR_DELIVERY') {
      data.dispatchedAt = now;
      if (extra?.courierId) {
        // Previne IDOR cross-tenant no vínculo de entregador
        const courier = await this.db.courier.findFirst({
          where: { id: extra.courierId, tenantId, isActive: true },
          select: { id: true },
        });
        if (!courier) {
          throw Errors.notFound('Entregador inválido para esta unidade');
        }
        data.courier = { connect: { id: courier.id } };
      }
    }
    if (targetStatus === 'COMPLETED') {
      data.completedAt = now;
      data.paidAt=order.paidAt??now;
    }
    if (targetStatus === 'CANCELED') {
      data.canceledAt = now;
      data.cancelReason = extra?.cancelReason ?? 'Cancelado pelo operador';
    }

    const updated=await this.db.$transaction(async tx=>{
      const row=await tx.order.update({where:{id:order.id,status:order.status},data,include:ORDER_FULL_INCLUDE});
      if(targetStatus==='COMPLETED'){
        if(row.payments.some(p=>p.status==='PENDING'&&p.method==='PIX'))throw Errors.conflict('Aguarde a confirmação do Pix');
        if(row.channel==='TABLE'&&!order.paidAt)throw Errors.conflict('Feche a comanda em Mesas');
        await tx.payment.updateMany({where:{orderId:order.id,status:'PENDING'},data:{status:'APPROVED',paidAt:now}});
        await postRewards(tx,row);
      }
      if(targetStatus==='CANCELED'&&row.loyaltyId)await reverseRewards(tx,row.id);
      return row;
    });

    const dto = serializeOrder(updated);
    realtimeBus.publish({
      type: targetStatus === 'CANCELED' ? 'order.canceled' : 'order.updated',
      tenantId,
      orderId: dto.id,
      trackingToken: dto.trackingToken,
      data: { orderId: dto.id, number: dto.number, status: dto.status },
    });

    return dto;
  }

  async updateKdsItemStatus(
    tenantId: string,
    orderId: string,
    itemId: string,
    stationStatus: StationItemStatus
  ): Promise<OrderDTO> {
    const order = await this.db.order.findFirst({
      where: { id: orderId, tenantId },
      include: { items: true },
    });
    if (!order) throw Errors.notFound('Pedido não encontrado');

    const item = order.items.find((i) => i.id === itemId);
    if (!item) throw Errors.notFound('Item do pedido não encontrado');

    await this.db.orderItem.update({
      where: { id: itemId },
      data: { stationStatus },
    });

    const refreshed = await this.db.order.findUniqueOrThrow({
      where: { id: order.id },
      include: ORDER_FULL_INCLUDE,
    });

    const now = new Date();
    let finalOrder = refreshed;

    if (refreshed.status === 'PAID' && (stationStatus === 'PREPARING' || stationStatus === 'READY')) {
      finalOrder = await this.db.order.update({
        where: { id: order.id },
        data: { status: 'IN_KITCHEN', kitchenStartedAt: refreshed.kitchenStartedAt ?? now },
        include: ORDER_FULL_INCLUDE,
      });
    }

    const allReady = finalOrder.items.every((it) => it.stationStatus === 'READY');
    if (allReady && (finalOrder.status === 'PAID' || finalOrder.status === 'IN_KITCHEN')) {
      finalOrder = await this.db.order.update({
        where: { id: order.id },
        data: { status: 'READY', readyAt: now },
        include: ORDER_FULL_INCLUDE,
      });
    }

    const dto = serializeOrder(finalOrder);
    realtimeBus.publish({
      type: 'order.item_updated',
      tenantId,
      orderId: dto.id,
      trackingToken: dto.trackingToken,
      data: { orderId: dto.id, number: dto.number, status: dto.status },
    });

    return dto;
  }

  async bumpStation(tenantId: string, orderId: string, station: KdsStation): Promise<OrderDTO> {
    const order = await this.db.order.findFirst({
      where: { id: orderId, tenantId },
      include: { items: true },
    });
    if (!order) throw Errors.notFound('Pedido não encontrado');

    const now = new Date();

    if (station === 'MONTAGEM') {
      await this.db.orderItem.updateMany({
        where: { orderId: order.id },
        data: { stationStatus: 'READY' },
      });
      const updated = await this.db.order.update({
        where: { id: order.id },
        data: {
          status: 'READY',
          kitchenStartedAt: order.kitchenStartedAt ?? now,
          readyAt: now,
        },
        include: ORDER_FULL_INCLUDE,
      });
      const dto = serializeOrder(updated);
      realtimeBus.publish({
        type: 'order.updated',
        tenantId,
        orderId: dto.id,
        trackingToken: dto.trackingToken,
        data: { orderId: dto.id, number: dto.number, status: dto.status },
      });
      return dto;
    }

    await this.db.orderItem.updateMany({
      where: { orderId: order.id, station },
      data: { stationStatus: 'READY' },
    });

    const refreshed = await this.db.order.findUniqueOrThrow({
      where: { id: order.id },
      include: ORDER_FULL_INCLUDE,
    });

    const allReady = refreshed.items.every((i) => i.stationStatus === 'READY');
    const updated = await this.db.order.update({
      where: { id: order.id },
      data: {
        status: allReady ? 'READY' : 'IN_KITCHEN',
        kitchenStartedAt: refreshed.kitchenStartedAt ?? now,
        readyAt: allReady ? now : refreshed.readyAt,
      },
      include: ORDER_FULL_INCLUDE,
    });

    const dto = serializeOrder(updated);
    realtimeBus.publish({
      type: 'order.updated',
      tenantId,
      orderId: dto.id,
      trackingToken: dto.trackingToken,
      data: { orderId: dto.id, number: dto.number, status: dto.status },
    });
    return dto;
  }

  async getBottleneckMetrics(tenantId: string) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const orders = await this.db.order.findMany({
      where: { tenantId, createdAt: { gte: since }, status: { not: 'CANCELED' } },
      select: {
        totalCents: true,
        status: true,
        createdAt: true,
        paidAt: true,
        kitchenStartedAt: true,
        readyAt: true,
        dispatchedAt: true,
        completedAt: true,
      },
    });

    const avgDiffMin = (pairs: Array<[Date | null, Date | null]>): number => {
      const diffs = pairs
        .filter((p): p is [Date, Date] => Boolean(p[0] && p[1]))
        .map(([a, b]) => Math.max(0, (b.getTime() - a.getTime()) / 60_000));
      if (diffs.length === 0) return 0;
      return Number((diffs.reduce((s, v) => s + v, 0) / diffs.length).toFixed(1));
    };

    const totalRevenueCents = orders.reduce((s, o) => s + o.totalCents, 0);
    const totalOrders = orders.length;

    return {
      periodHours: 24,
      totalOrders,
      totalRevenueCents,
      averageTicketCents: totalOrders > 0 ? Math.round(totalRevenueCents / totalOrders) : 0,
      avgAcceptedToKitchenMin: avgDiffMin(orders.map((o) => [o.paidAt ?? o.createdAt, o.kitchenStartedAt])),
      avgKitchenToReadyMin: avgDiffMin(orders.map((o) => [o.kitchenStartedAt ?? o.paidAt ?? o.createdAt, o.readyAt])),
      avgReadyToDeliveryMin: avgDiffMin(orders.map((o) => [o.readyAt, o.dispatchedAt ?? o.completedAt])),
      activeInKitchen: orders.filter((o) => o.status === 'PAID' || o.status === 'IN_KITCHEN').length,
      readyForDispatch: orders.filter((o) => o.status === 'READY').length,
    };
  }
}

export const orderService = new OrderService();
