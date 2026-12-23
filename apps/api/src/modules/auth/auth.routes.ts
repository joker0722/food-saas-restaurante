import {alertRoutes} from '../alerts/alerts.js';
import { sessionRoutes,checkOtp } from './sessions.js';
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  ALL_PERMISSION_KEYS,
  mergeRolePermissions,
  type ConfigurableRole,
} from '@food-saas/shared';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { Errors } from '../../common/errors/app-error.js';
import {
  invalidateUserAuthCache,
  requireAuth,
  signAccessToken,
} from '../../common/middleware/auth.middleware.js';
import { sseTicketStore } from '../../common/security/sse-ticket.service.js';
import { loginBruteForceGuard } from '../../common/security/defense.service.js';
import { recordAuditLog } from '../../common/security/audit.service.js';

const loginSchema = z.object({
  otp:z.string().length(6).optional(),
  email: z.string().email().max(160),
  password: z.string().min(4).max(128),
  tenantSlug: z.string().min(2).max(64).optional(),
});

const verifyPinSchema = z.object({
  pin: z.string().min(4).max(8),
});

// Hash bcrypt dummy para mitigar timing oracle na enumeração de e-mails no login
const DUMMY_BCRYPT_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8uP2C3x0h8L5/2fF4rR.2w5S5gG7m2';

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export async function issueSessionCookies(
  reply: FastifyReply,
  params: { sessionId:string;userId: string; tenantId: string; accessToken: string }
): Promise<string> {
  const rawRefresh = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: {
      tenantId: params.tenantId,
      id:params.sessionId,device:reply.request.headers['user-agent']?.slice(0,200),
      userId: params.userId,
      tokenHash: hashToken(rawRefresh),
      expiresAt,
    },
  });

  const isProd = env.NODE_ENV === 'production';
  const cookieOpts = {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax' as const,
    path: '/',
  };

  reply.setCookie('fs_access', params.accessToken, {
    ...cookieOpts,
    maxAge: 12 * 60 * 60,
  });
  reply.setCookie('fs_refresh', rawRefresh, {
    ...cookieOpts,
    maxAge: 7 * 24 * 60 * 60,
  });

  return rawRefresh;
}

export async function verifyManagerPinForTenant(
  tenantId: string,
  pin: string
): Promise<{ id: string; name: string; role: string } | null> {
  const managers = await prisma.user.findMany({
    where: {
      tenantId,
      role: { in: ['OWNER', 'MANAGER'] },
      isActive: true,
      managerPinHash: { not: null },
    },
    select: { id: true, name: true, role: true, managerPinHash: true },
  });

  for (const mgr of managers) {
    if (mgr.managerPinHash && (await bcrypt.compare(pin, mgr.managerPinHash))) {
      return { id: mgr.id, name: mgr.name, role: mgr.role };
    }
  }

  return null;
}

export async function authRoutes(app: FastifyInstance) {
  sessionRoutes(app);alertRoutes(app);
  app.post(
    '/api/v1/auth/login',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes',
        },
      },
    },
    async (request, reply) => {
      const body = loginSchema.parse(request.body);
      const emailNorm = body.email.toLowerCase().trim();

      const lockState = loginBruteForceGuard.isLocked('staff', emailNorm);
      if (lockState.locked) {
        throw Errors.tooManyRequests(
          `Muitas tentativas inválidas. Aguarde ${Math.ceil(lockState.retryAfterSeconds / 60)} min.`
        );
      }

      const user = await prisma.user.findFirst({
        where: {
          email: emailNorm,
          isActive: true,
          ...(body.tenantSlug ? { tenant: { slug: body.tenantSlug } } : {}),
        },
        include: {
          tenant: {
            select: { id: true, name: true, slug: true, isActive: true, rolePermissionsJson: true },
          },
        },
      });

      if (!user || !user.tenant.isActive) {
        // Consome tempo equivalente ao bcrypt.compare para evitar timing attack de enumeração de e-mail
        await bcrypt.compare(body.password, DUMMY_BCRYPT_HASH);
        loginBruteForceGuard.recordFailure('staff', emailNorm);
        throw Errors.unauthorized('Credenciais inválidas');
      }

      const valid = await bcrypt.compare(body.password, user.passwordHash);
      if (!valid) {
        const result = loginBruteForceGuard.recordFailure('staff', emailNorm);
        if (result.lockedNow) {
          await recordAuditLog({
            tenantId: user.tenantId,
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            action: 'SECURITY_LOGIN_LOCKOUT',
            entityType: 'User',
            entityId: user.id,
            details: { failures: result.failures, email: emailNorm },
            ipAddress: request.ip,
          });
        }
        throw Errors.unauthorized('Credenciais inválidas');
      }

      if(user.otpSecret){
        if(!body.otp)throw Errors.unauthorized('Informe o código do autenticador');
        try{await checkOtp(user.id,user.otpSecret,body.otp)}catch(e){loginBruteForceGuard.recordFailure('staff',emailNorm);throw e}
      }
      loginBruteForceGuard.recordSuccess('staff', emailNorm);

      const sessionId=crypto.randomUUID();
      const authPayload = {sessionId,
        userId: user.id,
        tenantId: user.tenantId,
        tenantSlug: user.tenant.slug,
        role: user.role,
        name: user.name,
        email: user.email,
      };

      const accessToken = signAccessToken(authPayload);
      await issueSessionCookies(reply, {sessionId,
        userId: user.id,
        tenantId: user.tenantId,
        accessToken,
      });

      const matrix = mergeRolePermissions(user.tenant.rolePermissionsJson);
      const permissions =
        user.role === 'OWNER'
          ? [...ALL_PERMISSION_KEYS]
          : ALL_PERMISSION_KEYS.filter((k) => matrix[user.role as ConfigurableRole]?.[k]);

      return {
        accessToken,
        user: {
          id: user.id,
          tenantId: user.tenantId,
          tenantSlug: user.tenant.slug,
          tenantName: user.tenant.name,
          name: user.name,
          email: user.email,
          role: user.role,
          permissions,
        },
      };
    }
  );

  // Rotação segura de Refresh Token via cookie HttpOnly + detecção de reuso (APT / sequestro de sessão)
  app.post(
    '/api/v1/auth/refresh',
    {
      config: {
        rateLimit: { max: 20, timeWindow: '15 minutes' },
      },
    },
    async (request, reply) => {
      const rawRefresh = request.cookies?.fs_refresh;
      if (!rawRefresh) {
        throw Errors.unauthorized('Refresh token ausente');
      }

      const tokenRow = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashToken(rawRefresh) },
        include: {
          user: {
            include: {
              tenant: { select: { id: true, name: true, slug: true, isActive: true } },
            },
          },
        },
      });

      // Detecção de replay de refresh token já revogado: revoga TODAS as sessões do usuário!
      if (tokenRow?.revokedAt) {
        await prisma.refreshToken.updateMany({
          where: { userId: tokenRow.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        invalidateUserAuthCache(tokenRow.userId);
        await recordAuditLog({
          tenantId: tokenRow.tenantId,
          userId: tokenRow.userId,
          userName: tokenRow.user.name,
          userRole: tokenRow.user.role,
          action: 'SECURITY_REFRESH_TOKEN_REUSE_DETECTED',
          entityType: 'RefreshToken',
          entityId: tokenRow.id,
          details: { actionTaken: 'ALL_SESSIONS_REVOKED' },
          ipAddress: request.ip,
        });
        reply.clearCookie('fs_access', { path: '/' });
        reply.clearCookie('fs_refresh', { path: '/' });
        throw Errors.unauthorized('Sessão comprometida detectada. Faça login novamente.');
      }

      if (
        !tokenRow ||
        tokenRow.expiresAt.getTime() < Date.now() ||
        !tokenRow.user.isActive ||
        !tokenRow.user.tenant.isActive
      ) {
        throw Errors.unauthorized('Refresh token inválido ou expirado');
      }

      await prisma.refreshToken.update({
        where: { id: tokenRow.id, revokedAt:null },
        data: { revokedAt: new Date() },
      });

      const user = tokenRow.user;
      const sessionId=globalThis.crypto.randomUUID();
      const accessToken = signAccessToken({sessionId,
        userId: user.id,
        tenantId: user.tenantId,
        tenantSlug: user.tenant.slug,
        role: user.role,
        name: user.name,
        email: user.email,
      });

      await issueSessionCookies(reply, {sessionId,
        userId: user.id,
        tenantId: user.tenantId,
        accessToken,
      });

      return { accessToken };
    }
  );

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const rawRefresh = request.cookies?.fs_refresh;
    if (rawRefresh) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(rawRefresh), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    reply.clearCookie('fs_access', { path: '/' });
    reply.clearCookie('fs_refresh', { path: '/' });
    return { loggedOut: true };
  });

  app.get('/api/v1/auth/me', { preHandler: [requireAuth] }, async (request) => {
    const tenant = await prisma.tenant.findUnique({
      where: { id: request.auth!.tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        isOpen: true,
        maxCashierDiscountPct: true,
        rolePermissionsJson: true,
      },
    });

    const matrix = mergeRolePermissions(tenant?.rolePermissionsJson);
    const role = request.auth!.role;
    const permissions =
      role === 'OWNER'
        ? [...ALL_PERMISSION_KEYS]
        : ALL_PERMISSION_KEYS.filter((k) => matrix[role as ConfigurableRole]?.[k]);

    return {
      user: {
        id: request.auth!.userId,
        tenantId: request.auth!.tenantId,
        tenantSlug: request.auth!.tenantSlug,
        tenantName: tenant?.name ?? '',
        name: request.auth!.name,
        email: request.auth!.email,
        role,
        permissions,
      },
      tenant: tenant
        ? {
            id: tenant.id,
            name: tenant.name,
            slug: tenant.slug,
            isOpen: tenant.isOpen,
            maxCashierDiscountPct: tenant.maxCashierDiscountPct,
          }
        : null,
    };
  });

  app.post('/api/v1/auth/sse-ticket', { preHandler: [requireAuth] }, async (request) => {
    const ticket = sseTicketStore.issue(request.auth!);
    return { ticket, expiresInSeconds: 30 };
  });

  app.post(
    '/api/v1/auth/verify-pin',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
        },
      },
    },
    async (request) => {
      const { pin } = verifyPinSchema.parse(request.body);
      const approvedBy = await verifyManagerPinForTenant(request.auth!.tenantId, pin);
      if (!approvedBy) {
        throw Errors.forbidden('PIN de gerente/dono inválido');
      }
      return { approved: true, approvedBy };
    }
  );
}
