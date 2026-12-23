import type { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../../config/prisma.js';
import { Errors } from '../errors/app-error.js';

export async function resolvePublicTenant(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const { slug } = request.params as { slug?: string };
  if (!slug) {
    throw Errors.notFound('Estabelecimento não informado');
  }

  const tenant = await prisma.tenant.findUnique({
    where: { slug },
    select: { id: true, isActive: true },
  });

  if (!tenant || !tenant.isActive) {
    throw Errors.notFound('Estabelecimento não encontrado ou inativo');
  }

  request.publicTenantId = tenant.id;
}
