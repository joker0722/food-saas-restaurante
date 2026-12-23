import { checkCustomer } from '../../common/middleware/permissions.js';
import { OAuth2Client } from 'google-auth-library';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { resolvePublicTenant } from '../../common/middleware/tenant-public.middleware.js';
import { normalizePhone } from '../marketing/marketing.service.js';
import { Errors } from '../../common/errors/app-error.js';
import { deriveJwtKey, loginBruteForceGuard } from '../../common/security/defense.service.js';

const DUMMY_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8uP2C3x0h8L5/2fF4rR.2w5S5gG7m2';

export interface CustomerTokenPayload {
  type: 'CUSTOMER';
  walletId: string;
  tenantId: string;
  phone: string;
}

const registerSchema = z.object({
  name: z.string().min(2).max(100),
  phone: z.string().min(8).max(30),
  email: z.string().email().max(160).optional().or(z.literal('')),
  password: z.string().min(6).max(128),
  defaultAddress: z.string().max(220).optional(),
  defaultNeighborhood: z.string().max(100).optional(),
  addressLat: z.number().min(-90).max(90).optional(),
  addressLng: z.number().min(-180).max(180).optional(),
});

const loginSchema = z.object({
  phone: z.string().min(8).max(30),
  password: z.string().min(4).max(128),
});

const updateProfileSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  email: z.string().email().max(160).optional().or(z.literal('')),
  defaultAddress: z.string().max(220).optional(),
  defaultNeighborhood: z.string().max(100).optional(),
  addressLat: z.number().min(-90).max(90).nullable().optional(),
  addressLng: z.number().min(-180).max(180).nullable().optional(),
});

const googleClient = new OAuth2Client();
const googleAuthSchema = z.object({ idToken: z.string().min(20).max(4096) });

const completeProfileSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  phone: z.string().min(8).max(30),
  defaultAddress: z.string().trim().min(4).max(220),
  defaultNeighborhood: z.string().max(100).optional(),
  addressLat: z.number().min(-90).max(90).optional(),
  addressLng: z.number().min(-180).max(180).optional(),
});

function getCustomerSigningKey(): string {
  return deriveJwtKey(env.JWT_SECRET, 'customer');
}

export function signCustomerToken(payload: CustomerTokenPayload): string {
  return jwt.sign(payload, getCustomerSigningKey(), {
    algorithm: 'HS256',
    issuer: 'food-saas',
    audience: 'food-saas-customer',
    expiresIn: '30d',
  });
}

export function getCustomerFromRequest(request: FastifyRequest, tenantId: string): CustomerTokenPayload {
  const header = request.headers.authorization;
  const cookieToken = (request as FastifyRequest & { cookies?: Record<string, string | undefined> })
    .cookies?.fs_cust;
  const raw = header?.startsWith('Bearer ') ? header.slice(7).trim() : cookieToken;
  if (!raw) throw Errors.unauthorized('Faça login para acessar sua conta');

  try {
    const decoded = jwt.verify(raw, getCustomerSigningKey(), {
      algorithms: ['HS256'],
      issuer: 'food-saas',
      audience: 'food-saas-customer',
    }) as Partial<CustomerTokenPayload>;
    if (
      decoded.type !== 'CUSTOMER' ||
      typeof decoded.walletId !== 'string' ||
      decoded.walletId.length === 0 ||
      decoded.tenantId !== tenantId
    ) {
      throw Errors.unauthorized('Sessão de cliente inválida');
    }
    return {
      type: 'CUSTOMER',
      walletId: decoded.walletId,
      tenantId: decoded.tenantId,
      phone: String(decoded.phone ?? ''),
    };
  } catch {
    throw Errors.unauthorized('Sessão de cliente expirada');
  }
}

function setCustomerCookie(reply: FastifyReply, token: string) {
  reply.setCookie('fs_cust', token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  });
}

export async function customersRoutes(app: FastifyInstance) {
  app.post(
    '/api/v1/public/:slug/customers/register',
    {
      preHandler: [resolvePublicTenant],
      config: { rateLimit: { max: 15, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      const body = registerSchema.parse(request.body);
      const tenantId = request.publicTenantId!;
      const phone = normalizePhone(body.phone);
      if (phone.length < 8) throw Errors.conflict('Informe um WhatsApp válido');

      const existing = await prisma.customerWallet.findUnique({
        where: { tenantId_phone: { tenantId, phone } },
      });
      if (existing) {
        throw Errors.conflict('Este WhatsApp já possui cadastro. Faça login!');
      }

      const passwordHash = await bcrypt.hash(body.password, 10);
      const wallet = await prisma.customerWallet.create({data: {
          tenantId,
          phone,
          name: body.name.trim(),
          email: body.email?.trim() || null,
          passwordHash,
          defaultAddress: body.defaultAddress?.trim() || null,
          defaultNeighborhood: body.defaultNeighborhood?.trim() || null,
          addressLat: body.addressLat ?? null,
          addressLng: body.addressLng ?? null,
        },
      });

      const token = signCustomerToken({
        type: 'CUSTOMER',
        walletId: wallet.id,
        tenantId,
        phone: wallet.phone,
      });
      setCustomerCookie(reply, token);

      return reply.status(201).send({
        customerToken: token,
        customer: {
          id: wallet.id,
          name: wallet.name,
          phone: wallet.phone,
          email: wallet.email,
          defaultAddress: wallet.defaultAddress,
          defaultNeighborhood: wallet.defaultNeighborhood,
          addressLat: wallet.addressLat,
          addressLng: wallet.addressLng,
          balanceCents: wallet.balanceCents,
          totalOrders: wallet.totalOrders,
        },
      });
    }
  );

  app.post(
    '/api/v1/public/:slug/customers/login',
    {
      preHandler: [resolvePublicTenant],
      config: { rateLimit: { max: 15, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      const body = loginSchema.parse(request.body);
      const tenantId = request.publicTenantId!;
      const phone = normalizePhone(body.phone);
      const lockKey = `${tenantId}:${phone}`;

      const lockState = loginBruteForceGuard.isLocked('customer', lockKey);
      if (lockState.locked) {
        throw Errors.tooManyRequests(
          `Muitas tentativas inválidas. Aguarde ${Math.ceil(lockState.retryAfterSeconds / 60)} min.`
        );
      }

      const wallet = await prisma.customerWallet.findUnique({
        where: { tenantId_phone: { tenantId, phone } },
      });

      if (!wallet || !wallet.passwordHash) {
        await bcrypt.compare(body.password, DUMMY_HASH);
        loginBruteForceGuard.recordFailure('customer', lockKey);
        throw Errors.unauthorized('WhatsApp ou senha inválidos');
      }

      const valid = await bcrypt.compare(body.password, wallet.passwordHash);
      if (!valid) {
        loginBruteForceGuard.recordFailure('customer', lockKey);
        throw Errors.unauthorized('WhatsApp ou senha inválidos');
      }

      loginBruteForceGuard.recordSuccess('customer', lockKey);

      const token = signCustomerToken({
        type: 'CUSTOMER',
        walletId: wallet.id,
        tenantId,
        phone: wallet.phone,
      });
      setCustomerCookie(reply, token);

      return {
        customerToken: token,
        customer: {
          id: wallet.id,
          name: wallet.name,
          phone: wallet.phone,
          email: wallet.email,
          defaultAddress: wallet.defaultAddress,
          defaultNeighborhood: wallet.defaultNeighborhood,
          addressLat: wallet.addressLat,
          addressLng: wallet.addressLng,
          balanceCents: wallet.balanceCents,
          totalOrders: wallet.totalOrders,
        },
      };
    }
  );

  app.post('/api/v1/public/:slug/customers/logout', async (_request, reply) => {
    reply.clearCookie('fs_cust', { path: '/' });
    return { loggedOut: true };
  });


  app.post(
    '/api/v1/public/:slug/customers/google',
    {
      preHandler: [resolvePublicTenant],
      config: { rateLimit: { max: 15, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      const body = googleAuthSchema.parse(request.body);
      const tenantId = request.publicTenantId!;

      await checkCustomer(tenantId, 'customer_google_login');
      if (!env.GOOGLE_CLIENT_ID) throw Errors.forbidden('Login Google indisponível');
      const ticket = await googleClient.verifyIdToken({
        idToken: body.idToken,
        audience: env.GOOGLE_CLIENT_ID,
      }).catch(() => null);
      const profile = ticket?.getPayload();
      if (!profile?.sub || !profile.email || !profile.email_verified) {
        throw Errors.unauthorized('Conta Google inválida ou não verificada');
      }

      // O e-mail do cadastro manual não comprova a identidade da conta Google.
      const googleSub = profile.sub;
      const wallet = await prisma.customerWallet.upsert({
        where: { tenantId_googleSub: { tenantId, googleSub } },
        create: {
          tenantId, googleSub, phone: 'g_' + googleSub,
          name: (profile.name || profile.email.split('@')[0]).slice(0, 100),
          email: profile.email.toLowerCase(),
        },
        update: { email: profile.email.toLowerCase() },
      });

      const token = signCustomerToken({
        type: 'CUSTOMER',
        walletId: wallet.id,
        tenantId,
        phone: wallet.phone,
      });
      setCustomerCookie(reply, token);

      const hasRealPhone = !wallet.phone.startsWith('g_') && wallet.phone.length >= 8;
      const needsProfileCompletion = !hasRealPhone || !wallet.defaultAddress;

      return {
        customerToken: token,
        needsProfileCompletion,
        customer: {
          id: wallet.id,
          name: wallet.name,
          phone: hasRealPhone ? wallet.phone : '',
          email: wallet.email,
          defaultAddress: wallet.defaultAddress,
          defaultNeighborhood: wallet.defaultNeighborhood,
          addressLat: wallet.addressLat,
          addressLng: wallet.addressLng,
          balanceCents: wallet.balanceCents,
          totalOrders: wallet.totalOrders,
        },
      };
    }
  );

  /**
   * Cadastro básico pós-Google: salva WhatsApp, endereço e GPS para receber pedidos.
   */
  app.post(
    '/api/v1/public/:slug/customers/complete-profile',
    { preHandler: [resolvePublicTenant] },
    async (request, reply) => {
      const tenantId = request.publicTenantId!;
      const auth = getCustomerFromRequest(request, tenantId);
      await checkCustomer(tenantId, 'customer_google_login');
      const body = completeProfileSchema.parse(request.body);

      const phone = normalizePhone(body.phone);
      if (phone.length < 8) {
        throw Errors.badRequest('Informe um número de WhatsApp válido (com DDD)');
      }

      const current = await prisma.customerWallet.findFirst({
        where: { id: auth.walletId, tenantId },
      });
      if (!current?.googleSub) throw Errors.unauthorized('Entre com o Google para concluir o cadastro.');

      // Verifica se já existe outra conta com esse mesmo telefone no mesmo tenant
      const phoneConflict = await prisma.customerWallet.findUnique({
        where: { tenantId_phone: { tenantId, phone } },
      });
      if (phoneConflict && phoneConflict.id !== current.id) {
        throw Errors.conflict('Este WhatsApp já está vinculado a outro cadastro nesta loja');
      }

      const updated = await prisma.customerWallet.update({
        where: { id: current.id },
        data: {
          phone,
          ...(body.name ? { name: body.name.trim() } : {}),
          defaultAddress: body.defaultAddress.trim(),
          defaultNeighborhood: body.defaultNeighborhood?.trim() || null,
          addressLat: body.addressLat ?? current.addressLat,
          addressLng: body.addressLng ?? current.addressLng,
        },
      });

      const refreshedToken = signCustomerToken({
        type: 'CUSTOMER',
        walletId: updated.id,
        tenantId,
        phone: updated.phone,
      });
      setCustomerCookie(reply, refreshedToken);

      return {
        completed: true,
        customerToken: refreshedToken,
        customer: {
          id: updated.id,
          name: updated.name,
          phone: updated.phone,
          email: updated.email,
          defaultAddress: updated.defaultAddress,
          defaultNeighborhood: updated.defaultNeighborhood,
          addressLat: updated.addressLat,
          addressLng: updated.addressLng,
          balanceCents: updated.balanceCents,
          totalOrders: updated.totalOrders,
        },
      };
    }
  );

  app.get(
    '/api/v1/public/:slug/customers/me',
    { preHandler: [resolvePublicTenant] },
    async (request) => {
      const tenantId = request.publicTenantId!;
      const auth = getCustomerFromRequest(request, tenantId);

      const wallet = await prisma.customerWallet.findFirst({
        where: { id: auth.walletId, tenantId },
      });
      if (!wallet) throw Errors.unauthorized('Conta não encontrada');

      if (wallet.googleSub && wallet.phone.startsWith('g_')) throw Errors.unauthorized('Conclua o cadastro com o Google');

      // Busca histórico de pedidos validando correspondência exata do telefone normalizado (incluindo DDD)
      const candidates = await prisma.order.findMany({
        where: {
          tenantId,
          loyaltyId: wallet.id,
        },
        orderBy: { createdAt: 'desc' },
        take: 40,
        select: {
          id: true,
          number: true,
          trackingToken: true,
          customerPhone: true,
          status: true,
          channel: true,
          totalCents: true,
          createdAt: true,
          items: { select: { productName: true, quantity: true } },
        },
      });
      const orders = candidates
        
        .slice(0, 15);

      return {
        customer: {
          id: wallet.id,
          name: wallet.name,
          phone: wallet.phone,
          email: wallet.email,
          defaultAddress: wallet.defaultAddress,
          defaultNeighborhood: wallet.defaultNeighborhood,
          addressLat: wallet.addressLat,
          addressLng: wallet.addressLng,
          balanceCents: wallet.balanceCents,
          totalOrders: wallet.totalOrders,
        },
        orders: orders.map(({ customerPhone: _phone, ...o }) => ({
          ...o,
          createdAt: o.createdAt.toISOString(),
        })),
      };
    }
  );

  app.patch(
    '/api/v1/public/:slug/customers/me',
    { preHandler: [resolvePublicTenant] },
    async (request) => {
      const tenantId = request.publicTenantId!;
      const auth = getCustomerFromRequest(request, tenantId);
      const body = updateProfileSchema.parse(request.body);

      const owned = await prisma.customerWallet.findFirst({
        where: { id: auth.walletId, tenantId },
        select: { id: true },
      });
      if (!owned) throw Errors.unauthorized('Conta não encontrada nesta loja');

      const updated = await prisma.customerWallet.update({
        where: { id: owned.id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.email !== undefined ? { email: body.email.trim() || null } : {}),
          ...(body.defaultAddress !== undefined
            ? { defaultAddress: body.defaultAddress.trim() || null }
            : {}),
          ...(body.defaultNeighborhood !== undefined
            ? { defaultNeighborhood: body.defaultNeighborhood.trim() || null }
            : {}),
          ...(body.addressLat !== undefined ? { addressLat: body.addressLat } : {}),
          ...(body.addressLng !== undefined ? { addressLng: body.addressLng } : {}),
        },
      });

      return {
        id: updated.id,
        name: updated.name,
        phone: updated.phone,
        defaultAddress: updated.defaultAddress,
        defaultNeighborhood: updated.defaultNeighborhood,
        addressLat: updated.addressLat,
        addressLng: updated.addressLng,
      };
    }
  );
}
