import type { FastifyRequest, FastifyReply } from 'fastify';
import { Errors } from '../errors/app-error.js';
import { featureGateService } from '../../modules/saas/feature-gate.service.js';

export async function requireActiveSubscriptionWrite(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const tenantId = request.auth?.tenantId ?? request.publicTenantId;
  if (!tenantId) return;

  const entitlements = await featureGateService.getTenantEntitlements(tenantId);
  if (entitlements.isWriteBlocked) {
    throw Errors.paymentRequired();
  }
}

export function requireFeature(featureKey: string) {
  return async function featureGuard(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    const tenantId = request.auth?.tenantId ?? request.publicTenantId;
    if (!tenantId) {
      throw Errors.unauthorized();
    }

    const entitlements = await featureGateService.getTenantEntitlements(tenantId);
    const flag = entitlements.features[featureKey];
    if (!flag || !flag.enabled) {
      throw Errors.featureDisabled(featureKey);
    }
  };
}
