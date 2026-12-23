import jwt from 'jsonwebtoken';
import type { FastifyRequest, FastifyReply } from 'fastify';
import { hasAllowedRole, type UserRole } from '@food-saas/shared';
import { env } from '../../config/env.js';
import { prisma } from '../../config/prisma.js';
import { Errors } from '../errors/app-error.js';
import { sseTicketStore } from '../security/sse-ticket.service.js';
import { deriveJwtKey } from '../security/defense.service.js';

export interface AuthContext {
  sessionId?: string;
  expiresAtMs?: number;
  userId: string;
  tenantId: string;
  tenantSlug: string;
  role: UserRole;
  name: string;
  email: string;
}

interface StaffJwtClaims extends AuthContext {
  tokenType: 'STAFF';
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
    publicTenantId?: string;
  }
}

interface ActiveCheckCache {
  active: boolean;
  role: UserRole;
  expiresAtMs: number;
}

const activeUserCache = new Map<string, ActiveCheckCache>();
const ACTIVE_CACHE_TTL_MS = 15_000;

function getStaffSigningKey(): string {
  return deriveJwtKey(env.JWT_SECRET, 'staff');
}

export function invalidateUserAuthCache(userId: string): void {
  activeUserCache.delete(userId);
}

export function signAccessToken(payload: AuthContext): string {
  const claims: StaffJwtClaims = { ...payload, tokenType: 'STAFF' };
  return jwt.sign(claims, getStaffSigningKey(), {
    algorithm: 'HS256',
    issuer: 'food-saas',
    audience: 'food-saas-staff',
    expiresIn: '12h',
  });
}

export function verifyAccessToken(token: string): AuthContext {
  try {
    const decoded = jwt.verify(token, getStaffSigningKey(), {
      algorithms: ['HS256'],
      issuer: 'food-saas',
      audience: 'food-saas-staff',
    }) as Partial<StaffJwtClaims>;

    if (
      !Number.isSafeInteger((decoded as jwt.JwtPayload).exp) ||
      decoded.tokenType !== 'STAFF' ||
      typeof decoded.userId !== 'string' ||
      decoded.userId.length === 0 ||
      typeof decoded.tenantId !== 'string' ||
      decoded.tenantId.length === 0
    ) {
      throw new Error('Invalid staff token claims');
    }

    return {
      userId: decoded.userId,
      sessionId: decoded.sessionId,
      expiresAtMs: Number((decoded as jwt.JwtPayload).exp) * 1000,
      tenantId: decoded.tenantId,
      tenantSlug: String(decoded.tenantSlug ?? ''),
      role: decoded.role as UserRole,
      name: String(decoded.name ?? ''),
      email: String(decoded.email ?? ''),
    };
  } catch {
    throw Errors.unauthorized('Token inválido ou expirado');
  }
}

export async function ensureUserAndTenantActive(auth: AuthContext): Promise<AuthContext> {
  if (!auth.userId || !auth.tenantId) {
    throw Errors.unauthorized('Contexto de autenticação inválido');
  }

  const now = Date.now();
  if (!auth.expiresAtMs || auth.expiresAtMs <= now) throw Errors.unauthorized('Sessão expirada');
  if (
    !auth.sessionId ||
    !(await prisma.refreshToken.findFirst({
      where: {
        id: auth.sessionId,
        userId: auth.userId,
        tenantId: auth.tenantId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    }))
  )
    throw Errors.unauthorized('Entre novamente para continuar');
  const cached = activeUserCache.get(auth.userId);
  if (cached && cached.expiresAtMs > now) {
    if (!cached.active) throw Errors.unauthorized('Sessão revogada: usuário ou unidade inativos');
    return { ...auth, role: cached.role };
  }

  const user = await prisma.user.findFirst({
    where: { id: auth.userId, tenantId: auth.tenantId },
    select: {
      isActive: true,
      role: true,
      tenant: { select: { isActive: true } },
    },
  });

  const active = Boolean(user && user.isActive && user.tenant.isActive);
  activeUserCache.set(auth.userId, {
    active,
    role: user?.role ?? auth.role,
    expiresAtMs: now + ACTIVE_CACHE_TTL_MS,
  });

  if (!active || !user) {
    throw Errors.unauthorized('Sessão revogada: usuário ou unidade inativos');
  }

  return { ...auth, role: user.role };
}

/**
 * Autenticação estrita via Authorization: Bearer OU cookie HttpOnly `fs_access`.
 * Nunca aceita JWT em query string.
 */
export async function requireAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  const cookieToken = (request as FastifyRequest & { cookies?: Record<string, string | undefined> })
    .cookies?.fs_access;

  let token: string | undefined;
  if (header?.startsWith('Bearer ')) {
    token = header.slice(7).trim();
  } else if (cookieToken) {
    token = cookieToken.trim();
  }

  if (!token) {
    throw Errors.unauthorized('Token de autenticação ausente');
  }

  const decoded = verifyAccessToken(token);
  request.auth = await ensureUserAndTenantActive(decoded);
}

/**
 * Autenticação dedicada para SSE usando ticket efêmero de uso único (30s) emitido via POST /auth/sse-ticket.
 */
export async function requireSseAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const decoded = verifyAccessToken(header.slice(7).trim());
    request.auth = await ensureUserAndTenantActive(decoded);
    return;
  }

  const ticket = (request.query as Record<string, string | undefined>)?.ticket;
  if (!ticket) {
    throw Errors.unauthorized('Ticket SSE ausente');
  }

  const auth = sseTicketStore.consume(ticket);
  if (!auth) {
    throw Errors.unauthorized('Ticket SSE inválido ou expirado');
  }

  request.auth = await ensureUserAndTenantActive(auth);
}

export function requireRoles(allowed: readonly UserRole[]) {
  return async function roleGuard(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    if (!request.auth) {
      throw Errors.unauthorized();
    }
    if (!hasAllowedRole(request.auth.role, allowed)) {
      throw Errors.forbidden(`Ação permitida apenas para: ${allowed.join(', ')}`);
    }
  };
}
