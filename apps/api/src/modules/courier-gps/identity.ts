import type { AuthContext } from '../../common/middleware/auth.middleware.js';
import { prisma } from '../../config/prisma.js';
import { Errors } from '../../common/errors/app-error.js';

export async function courierFor({ userId, name, tenantId }: AuthContext) {
  const courier = await prisma.courier.upsert({
    where: { userId },
    create: { userId, tenantId, name },
    update: {},
    select: { id: true, name: true, tenantId: true, isActive: true },
  });
  if (!courier.isActive || courier.tenantId !== tenantId) throw Errors.forbidden('Entregador indisponível');
  return courier;
}
