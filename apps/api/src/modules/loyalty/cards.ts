import { randomBytes, createHash } from 'node:crypto';
import type { FastifyRequest, FastifyReply, FastifyInstance } from 'fastify';
import type { Prisma, Order } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { Errors } from '../../common/errors/app-error.js';
import { resolvePublicTenant } from '../../common/middleware/tenant-public.middleware.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { requirePermission } from '../../common/middleware/permissions.js';
import { getCustomerFromRequest } from '../customers/customers.routes.js';

const hash = (id: string, key: string) =>
  createHash('sha256')
    .update(id + '|' + key)
    .digest('hex');
const cookie = (id: string) => 'card_' + hash(id, '').slice(0, 14);
function remember(req: FastifyRequest, res: FastifyReply, id: string, key: string) {
  res.setCookie(cookie(id), key, {
    path: '/api/v1/public',
    httpOnly: true,
    sameSite: 'lax',
    secure: req.protocol === 'https' || process.env.NODE_ENV === 'production',
    maxAge: 31536000,
  });
}
export async function issueCard(
  tenantId: string,
  db: Prisma.TransactionClient = prisma,
  key = randomBytes(16).toString('hex'),
) {
  const guestRef = randomBytes(6).toString('hex').toUpperCase();
  const wallet = await db.customerWallet.create({
    data: {
      tenantId,
      phone: 'guest_' + guestRef,
      name: 'Visitante ' + guestRef,
      guestHash: hash(tenantId, key),
      guestRef,
    },
  });
  return { wallet, key };
}
export async function current(req: FastifyRequest, tenantId: string) {
  let id;
  try {
    id = getCustomerFromRequest(req, tenantId).walletId;
  } catch {}
  const key = req.cookies?.[cookie(tenantId)];
  if (!id && !key) return null;
  const wallet = await prisma.customerWallet.findFirst({
    where: { tenantId, ...(id ? { id } : { guestHash: hash(tenantId, key!) }) },
  });
  return wallet ? { wallet, key: id ? undefined : key } : null;
}
export async function checkoutCard(req: FastifyRequest, res: FastifyReply, id: string, pin?: string) {
  if (pin !== undefined) {
    const t = await prisma.tenant.findUnique({ where: { id }, select: { tablePinHash: true } });
    if (t?.tablePinHash && !(await bcrypt.compare(pin, t.tablePinHash)))
      throw Errors.conflict('Confira o código do salão com a equipe');
  }
  const card = (await current(req, id)) ?? (await issueCard(id));
  if (card.key) remember(req, res, id, card.key);
  return card.wallet.id;
}
export function cards(app: FastifyInstance) {
  app.get(
    '/api/v1/public/cep/:cep',
    { config: { rateLimit: { max: 25, timeWindow: '1 minute' } } },
    async (req) => {
      const { cep } = z.object({ cep: z.string().regex(/^\d{8}$/) }).parse(req.params);
      const r = await fetch('https://viacep.com.br/ws/' + cep + '/json/', {
        signal: AbortSignal.timeout(4500),
      });
      const a = z.object({ logradouro: z.string().min(1), bairro: z.string() }).parse(await r.json());
      return { address: [a.logradouro, a.bairro].filter(Boolean).join(' - ') };
    },
  );
  const path = '/api/v1/public/:slug/loyalty';
  app.get(path, { preHandler: [resolvePublicTenant] }, async (req, res) => {
    res.header('Cache-Control', 'private, no-store');
    const id = req.publicTenantId!;
    const card = await current(req, id);
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id },
      select: { cashbackPercent: true, tablePinHash: true },
    });
    const history = card
      ? await prisma.walletTransaction.findMany({
          where: { walletId: card.wallet.id },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { amountCents: true, createdAt: true },
        })
      : [];
    return {
      history,
      rate: Math.min(25, tenant.cashbackPercent),
      pin: !!tenant.tablePinHash,
      ref: card?.wallet.guestRef,
      key: card?.key,
      balanceCents: card?.wallet.balanceCents ?? 0,
      totalOrders: card?.wallet.totalOrders ?? 0,
    };
  });
  app.post(
    path + '/recover',
    { preHandler: [resolvePublicTenant], config: { rateLimit: { max: 8, timeWindow: '10 minutes' } } },
    async (req, res) => {
      const id = req.publicTenantId!;
      const key = z.object({ key: z.string().regex(/^[a-f0-9]{32}$/) }).parse(req.body).key;
      const old = await current(req, id);
      if (old && !old.key) throw Errors.conflict('Saia da conta para usar um cartão de visitante.');
      const wallet = await prisma.customerWallet.findFirst({
        where: { tenantId: id, guestHash: hash(id, key) },
      });
      if (!wallet) throw Errors.notFound('Cartão não encontrado nesta loja');
      remember(req, res, id, key);
      return { ok: true };
    },
  );
  app.put(
    '/api/v1/marketing/salon-pin',
    { preHandler: [requireAuth, requirePermission('manage_team')] },
    async (req) => {
      const pin = z.object({ pin: z.string().regex(/^(?:\d{4,8})?$/) }).parse(req.body).pin;
      await prisma.tenant.update({
        where: { id: req.auth!.tenantId },
        data: { tablePinHash: pin ? await bcrypt.hash(pin, 10) : null },
      });
      return { ok: true };
    },
  );
  app.get(
    '/api/v1/marketing/card/:ref',
    { preHandler: [requireAuth, requirePermission('manage_marketing', 'manage_cash_register')] },
    async (req) => {
      const { ref } = req.params as { ref: string };
      const w = await prisma.customerWallet.findFirst({
        where: { tenantId: req.auth!.tenantId, guestRef: ref.toUpperCase() },
        select: { balanceCents: true, totalOrders: true },
      });
      if (!w) throw Errors.notFound('Cartão não encontrado');
      return w;
    },
  );
}

export async function postRewards(tx: Prisma.TransactionClient, o: Order) {
  if (!o.loyaltyId) return;
  const { cashbackPercent } = await tx.tenant.findUniqueOrThrow({
    where: { id: o.tenantId },
    select: { cashbackPercent: true },
  });
  const earned = Math.round((o.totalCents * Math.min(25, Math.max(0, cashbackPercent))) / 100);
  const result = await tx.order.updateMany({
    where: { id: o.id, loyaltyPosted: false, loyaltyReversed: false, status: { not: 'CANCELED' } },
    data: { loyaltyPosted: true, cashbackEarnedCents: earned },
  });
  if (!result.count) return;
  await tx.customerWallet.update({
    where: { id: o.loyaltyId, tenantId: o.tenantId },
    data: {
      balanceCents: { increment: earned },
      totalOrders: { increment: 1 },
      totalSpentCents: { increment: o.totalCents },
      lastOrderAt: new Date(),
    },
  });
  if (earned)
    await tx.walletTransaction.create({
      data: {
        orderId: o.id,
        walletId: o.loyaltyId,
        type: 'EARN',
        amountCents: earned,
        note: 'Pedido #' + o.number,
      },
    });
}
export async function reverseRewards(tx: Prisma.TransactionClient, id: string) {
  if (
    !(
      await tx.order.updateMany({
        where: { id, loyaltyId: { not: null }, loyaltyReversed: false },
        data: { loyaltyReversed: true },
      })
    ).count
  )
    return;
  const o = await tx.order.findUniqueOrThrow({ where: { id } });
  const delta = o.cashbackRedeemedCents - o.cashbackEarnedCents;
  await tx.customerWallet.update({
    where: { id: o.loyaltyId!, tenantId: o.tenantId },
    data: {
      balanceCents: { increment: delta },
      totalOrders: { decrement: o.loyaltyPosted ? 1 : 0 },
      totalSpentCents: { decrement: o.loyaltyPosted ? o.totalCents : 0 },
    },
  });
  if (delta)
    await tx.walletTransaction.create({
      data: {
        orderId: id,
        walletId: o.loyaltyId!,
        type: 'ADJUSTMENT',
        amountCents: delta,
        note: 'Estorno #' + o.number,
      },
    });
}
