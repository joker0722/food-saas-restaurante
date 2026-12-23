import type { PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../../config/prisma.js';
import { Errors } from '../../common/errors/app-error.js';

export interface ExpectedCashBreakdown {
  openingCents: number;
  cashSalesCents: number;
  suppliesCents: number;
  withdrawalsCents: number;
  expectedCents: number;
}

/**
 * Fórmula oficial de auditoria do caixa cego:
 * esperado = abertura + vendas_em_dinheiro_aprovadas + suprimentos - sangrias
 */
export function calculateExpectedCashCents(params: {
  openingCents: number;
  cashSalesCents: number;
  suppliesCents: number;
  withdrawalsCents: number;
}): ExpectedCashBreakdown {
  const expectedCents =
    params.openingCents +
    params.cashSalesCents +
    params.suppliesCents -
    params.withdrawalsCents;

  return {
    ...params,
    expectedCents,
  };
}

export class CashRegisterService {
  constructor(private readonly db: PrismaClient = defaultPrisma) {}

  async getOpenRegister(tenantId: string) {
    return this.db.cashRegister.findFirst({
      where: { tenantId, closedAt: null },
      include: {
        openedBy: { select: { id: true, name: true, role: true } },
        movements: {
          include: { user: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { openedAt: 'desc' },
    });
  }

  async openRegister(tenantId: string, userId: string, openingCents: number) {
    const existing = await this.getOpenRegister(tenantId);
    if (existing) {
      throw Errors.conflict('Já existe um caixa aberto para esta unidade');
    }

    return this.db.cashRegister.create({
      data: {
        tenantId,
        openedById: userId,
        openingCents,
      },
      include: {
        openedBy: { select: { id: true, name: true, role: true } },
        movements: true,
      },
    });
  }

  async addMovement(
    tenantId: string,
    userId: string,
    input: { type: 'SUPPLY' | 'WITHDRAWAL'; amountCents: number; reason: string }
  ) {
    const open = await this.getOpenRegister(tenantId);
    if (!open) {
      throw Errors.conflict('Nenhum caixa aberto no momento');
    }

    return this.db.cashMovement.create({
      data: {
        cashRegisterId: open.id,
        userId,
        type: input.type,
        amountCents: input.amountCents,
        reason: input.reason,
      },
      include: { user: { select: { id: true, name: true } } },
    });
  }

  /**
   * Fechamento cego: operador informa closingCents contado sem ver o esperado.
   * O servidor calcula expectedCents e grava ambos para auditoria do dono/gerente.
   */
  async blindCloseRegister(
    tenantId: string,
    input: { closingCents: number; closingNotes?: string }
  ) {
    const open = await this.db.cashRegister.findFirst({
      where: { tenantId, closedAt: null },
      include: { movements: true },
    });

    if (!open) {
      throw Errors.notFound('Nenhum caixa aberto para fechar');
    }

    // Soma todos os pagamentos em DINHEIRO aprovados neste turno
    const cashPayments = await this.db.payment.aggregate({
      where: {
        tenantId,
        method: 'CASH',
        status: 'APPROVED',
        paidAt: { gte: open.openedAt },
      },
      _sum: { amountCents: true },
    });

    const suppliesCents = open.movements
      .filter((m) => m.type === 'SUPPLY')
      .reduce((acc, m) => acc + m.amountCents, 0);

    const withdrawalsCents = open.movements
      .filter((m) => m.type === 'WITHDRAWAL')
      .reduce((acc, m) => acc + m.amountCents, 0);

    const breakdown = calculateExpectedCashCents({
      openingCents: open.openingCents,
      cashSalesCents: cashPayments._sum.amountCents ?? 0,
      suppliesCents,
      withdrawalsCents,
    });

    const closed = await this.db.cashRegister.update({
      where: { id: open.id },
      data: {
        closingCents: input.closingCents,
        expectedCents: breakdown.expectedCents,
        closingNotes: input.closingNotes,
        closedAt: new Date(),
      },
      include: {
        openedBy: { select: { id: true, name: true } },
        movements: true,
      },
    });

    return {
      register: closed,
      differenceCents: input.closingCents - breakdown.expectedCents,
      breakdown,
    };
  }
}

export const cashRegisterService = new CashRegisterService();
