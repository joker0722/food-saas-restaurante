import type { PrismaClient, SubscriptionStatus } from '@prisma/client';
import { prisma as defaultPrisma } from '../../config/prisma.js';

export interface ResolvedFeature {
  key: string;
  enabled: boolean;
  limitInt: number | null;
  source: 'OVERRIDE' | 'PLAN' | 'DEFAULT';
}

export interface TenantEntitlements {
  tenantId: string;
  planCode: string;
  planName: string;
  subscriptionStatus: SubscriptionStatus | 'NONE';
  graceUntil: Date | null;
  isWriteBlocked: boolean;
  limits: {
    maxUsers: number;
    maxTables: number;
    maxLocations: number;
  };
  features: Record<string, ResolvedFeature>;
}

interface CacheEntry {
  value: TenantEntitlements;
  expiresAtMs: number;
}

const CACHE_TTL_MS = 60_000;

/**
 * Avalia precedência de flags:
 * 1) TenantFeatureOverride (se não expirado)
 * 2) PlanFeature (do plano da assinatura vigente)
 * 3) FeatureFlag.defaultBool / defaultInt
 */
export function evaluateFeaturePrecedence(params: {
  allFlags: Array<{ id: string; key: string; defaultBool: boolean; defaultInt: number | null }>;
  planFeatures: Array<{ featureId: string; enabledBool: boolean; limitInt: number | null }>;
  overrides: Array<{
    featureId: string;
    enabledBool: boolean | null;
    limitInt: number | null;
    expiresAt: Date | null;
  }>;
  now?: Date;
}): Record<string, ResolvedFeature> {
  const now = params.now ?? new Date();
  const planMap = new Map(params.planFeatures.map((pf) => [pf.featureId, pf]));
  const overrideMap = new Map(
    params.overrides
      .filter((ov) => !ov.expiresAt || ov.expiresAt.getTime() > now.getTime())
      .map((ov) => [ov.featureId, ov])
  );

  const result: Record<string, ResolvedFeature> = {};

  for (const flag of params.allFlags) {
    const ov = overrideMap.get(flag.id);
    const pf = planMap.get(flag.id);

    if (ov && (ov.enabledBool !== null || ov.limitInt !== null)) {
      result[flag.key] = {
        key: flag.key,
        enabled: ov.enabledBool ?? pf?.enabledBool ?? flag.defaultBool,
        limitInt: ov.limitInt ?? pf?.limitInt ?? flag.defaultInt ?? null,
        source: 'OVERRIDE',
      };
    } else if (pf) {
      result[flag.key] = {
        key: flag.key,
        enabled: pf.enabledBool,
        limitInt: pf.limitInt ?? flag.defaultInt ?? null,
        source: 'PLAN',
      };
    } else {
      result[flag.key] = {
        key: flag.key,
        enabled: flag.defaultBool,
        limitInt: flag.defaultInt ?? null,
        source: 'DEFAULT',
      };
    }
  }

  return result;
}

export function isSubscriptionWriteBlocked(
  status: SubscriptionStatus | 'NONE',
  graceUntil: Date | null,
  now = new Date()
): boolean {
  if (status === 'EXPIRED' || status === 'CANCELED') return true;
  if (status === 'PAST_DUE') {
    if (!graceUntil) return true;
    return now.getTime() > graceUntil.getTime();
  }
  return false;
}

export class FeatureGateService {
  private cache = new Map<string, CacheEntry>();

  constructor(private readonly db: PrismaClient = defaultPrisma) {}

  invalidate(tenantId: string): void {
    this.cache.delete(tenantId);
  }

  invalidateAll(): void {
    this.cache.clear();
  }

  async getTenantEntitlements(tenantId: string, now = new Date()): Promise<TenantEntitlements> {
    const cached = this.cache.get(tenantId);
    if (cached && cached.expiresAtMs > now.getTime()) {
      return cached.value;
    }

    const [allFlags, subscription, overrides] = await Promise.all([
      this.db.featureFlag.findMany(),
      this.db.subscription.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        include: {
          plan: {
            include: { features: true },
          },
        },
      }),
      this.db.tenantFeatureOverride.findMany({ where: { tenantId } }),
    ]);

    const status: SubscriptionStatus | 'NONE' = subscription?.status ?? 'NONE';
    const graceUntil = subscription?.graceUntil ?? null;

    const features = evaluateFeaturePrecedence({
      allFlags,
      planFeatures: subscription?.plan.features ?? [],
      overrides,
      now,
    });

    const entitlements: TenantEntitlements = {
      tenantId,
      planCode: subscription?.plan.code ?? 'ESSENCIAL',
      planName: subscription?.plan.name ?? 'Essencial',
      subscriptionStatus: status,
      graceUntil,
      isWriteBlocked: isSubscriptionWriteBlocked(status, graceUntil, now),
      limits: {
        maxUsers: subscription?.plan.maxUsers ?? 2,
        maxTables: subscription?.plan.maxTables ?? 0,
        maxLocations: subscription?.plan.maxLocations ?? 1,
      },
      features,
    };

    this.cache.set(tenantId, {
      value: entitlements,
      expiresAtMs: now.getTime() + CACHE_TTL_MS,
    });

    return entitlements;
  }
}

export const featureGateService = new FeatureGateService();
