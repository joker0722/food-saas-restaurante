import { describe, it, vi, expect } from 'vitest';
import type { Order, Prisma } from '@prisma/client';
import { postRewards, reverseRewards, issueCard } from '../modules/loyalty/cards.js';

describe('Cartão de visitante', () => {
  it('guarda somente hash e separa por loja', async () => {
    const create = vi.fn(({ data }) => data);
    const tx = { customerWallet: { create } } as unknown as Prisma.TransactionClient;
    const one = await issueCard('a', tx);
    const two = await issueCard('b', tx, one.key);
    expect(one.key).toMatch(/^[a-f0-9]{32}$/);
    expect(one.wallet.guestHash).not.toEqual(two.wallet.guestHash);
    expect(JSON.stringify(one.wallet)).not.toContain(one.key);
  });
  it('credita apenas uma vez e estorna uma vez incluindo o resgate', async () => {
    const o = {
      id: 'order',
      number: 8,
      loyaltyId: 'visitor',
      tenantId: 'a',
      totalCents: 2100,
      cashbackRedeemedCents: 200,
    } as Order;
    const update = vi.fn(),
      create = vi.fn();
    const tx = {
      tenant: { findUniqueOrThrow: async () => ({ cashbackPercent: 5 }) },
      order: {
        updateMany: vi
          .fn()
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 0 }),
        findUniqueOrThrow: async () => ({ ...o, loyaltyPosted: true, cashbackEarnedCents: 105 }),
      },
      customerWallet: { update },
      walletTransaction: { create },
    } as unknown as Prisma.TransactionClient;
    await postRewards(tx, o);
    await postRewards(tx, o);
    await reverseRewards(tx, o.id);
    await reverseRewards(tx, o.id);
    expect(update).toHaveBeenCalledTimes(2);
    expect(create.mock.calls.map((c) => c[0].data.amountCents)).toEqual([105, 95]);
    expect(update.mock.calls[0][0].where).toEqual({ id: 'visitor', tenantId: 'a' });
  });
});
