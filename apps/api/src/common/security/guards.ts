import type { FastifyRequest, FastifyReply } from 'fastify';
import { isStrictWebOriginAllowed } from '../../app.js';
import { env } from '../../config/env.js';
import { Errors } from '../errors/app-error.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Defesa estrita contra CSRF para requisições autenticadas por Cookie HttpOnly
 * (staff `fs_access`/`fs_refresh` e cliente `fs_cust`):
 * - Bloqueia Sec-Fetch-Site: cross-site
 * - Bloqueia Origin: null (iframes sandboxed / data: URIs / phishing)
 * - Exige Origin (ou Referer) presente na allowlist explícita CORS_ORIGIN
 */
export function validateCookieCsrfOrigin(params: {
  method: string;
  hasAuthCookie: boolean;
  hasBearerHeader: boolean;
  origin?: string;
  referer?: string;
  secFetchSite?: string;
}): boolean {
  if (!STATE_CHANGING_METHODS.has(params.method.toUpperCase())) return true;
  // Se autenticou explicitamente por Authorization: Bearer (não cookie), CSRF de cookie não se aplica
  if (params.hasBearerHeader || !params.hasAuthCookie) return true;

  if (params.secFetchSite && params.secFetchSite.toLowerCase() === 'cross-site') {
    return false;
  }

  if (params.origin) {
    return isStrictWebOriginAllowed(params.origin);
  }
  if (params.referer) {
    try {
      const refOrigin = new URL(params.referer).origin;
      return isStrictWebOriginAllowed(refOrigin);
    } catch {
      return false;
    }
  }
  return false;
}

export async function csrfCookieGuard(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const cookies = (request as FastifyRequest & { cookies?: Record<string, string | undefined> })
    .cookies;
  const hasAuthCookie = Boolean(
    cookies?.fs_access || cookies?.fs_refresh || cookies?.fs_cust || cookies?.fs_master || Object.keys(cookies??{}).some(name=>name.startsWith("card_"))
  );
  // Um cabeçalho extra não dispensa a verificação de origem de uma sessão por cookie.
  const secFetchSite =
    typeof request.headers['sec-fetch-site'] === 'string'
      ? request.headers['sec-fetch-site']
      : undefined;

  let ok = validateCookieCsrfOrigin({
    method: request.method,
    hasAuthCookie,
    hasBearerHeader: false,
    origin: request.headers.origin,
    referer: request.headers.referer,
    secFetchSite,
  });

  // Em desenvolvimento local, permite proxy same-origin do Next.js (acesso via Wi-Fi LAN ou túnel HTTPS no celular)
  // mantendo bloqueio estrito contra Origin: null e Sec-Fetch-Site: cross-site.
  if (
    !ok &&
    env.NODE_ENV === 'development' &&
    secFetchSite?.toLowerCase() !== 'cross-site' &&
    request.headers.origin &&
    request.headers.origin !== 'null'
  ) {
    const forwardedHost = String(
      request.headers['x-forwarded-host'] ?? request.headers.host ?? ''
    )
      .split(',')[0]
      .trim()
      .toLowerCase();
    try {
      const originHost = new URL(request.headers.origin).host.toLowerCase();
      if (forwardedHost && originHost === forwardedHost) {
        ok = true;
      }
    } catch {
      ok = false;
    }
  }

  if (!ok) {
    throw Errors.forbidden('Origem não autorizada (proteção CSRF)');
  }
}

const RESERVED_SLUGS = new Set([
  'admin',
  'master',
  'mesa',
  'garcom',
  'login',
  'hub',
  'criar-loja',
  'motoboy',
  'pedido',
  'api',
  'health',
  'static',
  '_next',
  'assets',
  'public',
  'webhook',
  'webhooks',
  'auth',
  'saas',
]);

export function isReservedTenantSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.toLowerCase().trim());
}

/**
 * Valida URL de imagem pública contra XSS (javascript:), Phishing (userinfo@),
 * data:, SSRF IPv4/IPv6 e IPs decimais/hexadecimais ofuscados.
 */
export function isSafePublicImageUrl(raw: string): boolean {
  if (!raw) return true;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    // Bloqueia phishing por credenciais embutidas (ex.: https://confiavel.com@atacante.evil)
    if (parsed.username || parsed.password) return false;

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '::' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:') ||
      host.startsWith('::ffff:') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^\d+$/.test(host) ||
      /^0x[0-9a-f]+$/i.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.localhost')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Impede escalação de privilégio: MANAGER não pode promover ninguém a OWNER,
 * nem editar/desativar um OWNER, nem alterar o próprio papel.
 */
export function assertStaffRoleMutationAllowed(params: {
  actorUserId: string;
  actorRole: string;
  targetUserId: string;
  targetCurrentRole: string;
  requestedRole?: string;
  requestedIsActive?: boolean;
}): void {
  if (params.actorUserId === params.targetUserId) {
    if (params.requestedIsActive === false) {
      throw Errors.conflict('Você não pode desativar o próprio usuário');
    }
    if (params.requestedRole && params.requestedRole !== params.actorRole) {
      throw Errors.forbidden('Você não pode alterar seu próprio nível de acesso');
    }
  }

  if (params.actorRole !== 'OWNER') {
    if (params.targetCurrentRole === 'OWNER') {
      throw Errors.forbidden('Apenas o Dono pode editar ou desativar a conta de um Dono');
    }
    if (params.requestedRole === 'OWNER') {
      throw Errors.forbidden('Apenas um Dono pode promover outro usuário para Dono');
    }
  }
}
