import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { env } from './config/env.js';
import { AppError } from './common/errors/app-error.js';
import { csrfCookieGuard } from './common/security/guards.js';
import { assertSafePayload } from './common/security/defense.service.js';
import { auditRoutes } from './common/security/audit.service.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { catalogRoutes } from './modules/catalog/catalog.routes.js';
import { inventoryRoutes } from './modules/inventory/inventory.routes.js';
import { ordersRoutes } from './modules/orders/orders.routes.js';
import { paymentsRoutes } from './modules/payments/payments.routes.js';
import { cashRegisterRoutes } from './modules/cash-register/cash-register.routes.js';
import { marketingRoutes } from './modules/marketing/marketing.routes.js';
import { teamRoutes } from './modules/team/team.routes.js';
import { tablesRoutes } from './modules/tables/tables.routes.js';
import { financeRoutes } from './modules/finance/finance.routes.js';
import { customersRoutes } from './modules/customers/customers.routes.js';
import { courierGpsRoutes } from './modules/courier-gps/courier-gps.routes.js';
import { requireAuth, requireSseAuth } from './common/middleware/auth.middleware.js';
import { masterRoutes, requireMasterAuth } from './modules/platform-master/master.routes.js';
import { downloadsRoutes } from './modules/downloads/downloads.routes.js';
import { saasRoutes } from './modules/saas/saas.routes.js';

const allowedOrigins = env.CORS_ORIGIN.split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export function isOriginAllowed(origin: string | undefined): boolean {
  // Permite Electron file:// (origin null/undefined) e clientes nativos sem origin no CORS
  if (!origin || origin === 'null') return true;
  return allowedOrigins.includes(origin);
}

/**
 * Validação estrita para proteção CSRF de Cookies HttpOnly:
 * NUNCA aceita Origin ausente ou 'null' (previne bypass via iframe sandbox / data: URI).
 */
export function isStrictWebOriginAllowed(origin: string | undefined): boolean {
  if (!origin || origin === 'null') return false;
  return allowedOrigins.includes(origin);
}

export function getAllowedCorsHeader(origin: string | undefined): string | undefined {
  if (!origin || origin === 'null') return undefined;
  return allowedOrigins.includes(origin) ? origin : undefined;
}

// Rotas deliberadamente acessíveis sem sessão de funcionário.
// A autenticação de cliente, QR, tracking e webhook ocorre no módulo de cada fluxo.
const nonStaff = new Set([
  'POST /auth/login',
  'POST /auth/refresh',
  'POST /auth/logout',
  'POST /master/login',
  'POST /master/logout',
  'GET /saas/plans',
  'POST /webhooks/mercadopago',
  'POST /dev/pix/:paymentId/simulate',
  'POST /public/saas/register',
  'GET /public/push-key',
  'GET /public/cep/:cep',
  'POST /public/:slug/orders',
  'GET /public/:slug/menu',
  'GET /public/:slug/salon-menu',
  'POST /public/:slug/salon-orders',
  'POST /public/:slug/coupons/validate',
  'GET /public/:slug/loyalty',
  'POST /public/:slug/loyalty/recover',
  'GET /public/orders/track/:trackingToken',
  'GET /public/orders/track/:trackingToken/stream',
  'GET /public/orders/track/:trackingToken/route',
  'POST /public/orders/track/:token/alerts',
  'GET /public/table/:qrToken',
  'POST /public/table/:qrToken/orders',
  'POST /public/table/:qrToken/request-bill',
  'POST /public/table/:qrToken/pay-pix',
  'POST /public/table/:qrToken/simulate-pix-paid',
  'POST /public/:slug/customers/register',
  'POST /public/:slug/customers/login',
  'POST /public/:slug/customers/google',
  'POST /public/:slug/customers/logout',
  'POST /public/:slug/customers/complete-profile',
  'GET /public/:slug/customers/me',
  'PATCH /public/:slug/customers/me',
]);

export function buildApp() {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'development'
        ? {
            serializers: {
              req: (req) => ({ method: req.method, id: req.id }),
              err: () => ({
                type: 'RequestError',
                stack: '',
                message: 'Falha no processamento da requisição',
              }),
            },
          }
        : false,
    bodyLimit: 256 * 1024, // 256 KB — mitiga abuso/DoS e Buffer Exhaustion
    connectionTimeout: 10_000, // 10s — mitiga ataques Slowloris / DDoS de conexão lenta
    requestTimeout: 15_000, // 15s — encerra requisições travadas
    keepAliveTimeout: 5_000,
    routerOptions: { maxParamLength: 100 }, // limita tamanho de parâmetros de rota
  });

  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/') || route.method === 'OPTIONS') return;
    const path = route.url.slice('/api/v1'.length);
    const method = route.method === 'HEAD' ? 'GET' : route.method;
    if (route.url.startsWith('/api/v1/') && nonStaff.has(method + ' ' + path)) return;
    const handlers = route.preHandler ? [route.preHandler].flat() : [];
    const guard = path.startsWith('/master/')
      ? requireMasterAuth
      : path === '/realtime/stream'
        ? requireSseAuth
        : requireAuth;
    if (!handlers.includes(guard)) route.preHandler = [guard, ...handlers];
  });

  app.addHook('onRequest', async (request, reply) => {
    const media = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
    if (media?.startsWith('multipart/') || request.headers['content-disposition']) {
      return reply
        .code(415)
        .send({ error: 'UNSUPPORTED_MEDIA', message: 'Envio de arquivos indisponível' });
    }
  });
  app.setNotFoundHandler(async (_request, reply) => {
    return reply.code(404).send({ error: 'NOT_FOUND', message: 'Rota não encontrada' });
  });

  app.register(cookie, {
    secret: env.JWT_SECRET,
  });

  app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    permittedCrossDomainPolicies: { permittedPolicies: 'none' },
  });

  app.register(cors, {
    origin: (origin, cb) => {
      if (isOriginAllowed(origin)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  });

  // 1. Proteção global contra Prototype Pollution, Null Bytes e JSON Bomb / Stack Exhaustion
  app.addHook('preValidation', async (request) => {
    assertSafePayload(request.params);
    assertSafePayload(request.query);
    if (request.body !== undefined && request.body !== null) {
      assertSafePayload(request.body);
    }
  });

  // 2. Proteção CSRF global para mutações autenticadas via Cookie HttpOnly (staff e cliente)
  app.addHook('preHandler', csrfCookieGuard);

  // 3. Impede cache de dados sensíveis (PII, financeiros, tokens) em proxies/navegadores
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/api/v1/')) {
      reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      reply.header('Pragma', 'no-cache');
    }
    return payload;
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: error.code,
        message: error.message,
        details: error.details,
      });
    }

    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Dados de entrada inválidos',
      });
    }

    // Mapeia erros conhecidos do Prisma sem vazar detalhes internos do banco
    const prismaErr = error as { code?: string };
    if (prismaErr.code === 'P2002') {
      return reply.status(409).send({
        error: 'DUPLICATE_ENTRY',
        message: 'Já existe um registro com este identificador único',
      });
    }
    if (prismaErr.code === 'P2025') {
      return reply.status(404).send({
        error: 'NOT_FOUND',
        message: 'Registro não encontrado',
      });
    }

    // Preserva statusCode de erros nativos do Fastify (ex.: 429 rate-limit, 413 payload too large)
    const fastifyErr = error as { statusCode?: number; message?: string };
    if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      return reply.status(fastifyErr.statusCode).send({
        error: 'REQUEST_ERROR',
        message:
          fastifyErr.statusCode === 429
            ? 'Muitas tentativas. Tente novamente mais tarde'
            : fastifyErr.statusCode === 413
              ? 'Requisição grande demais'
              : fastifyErr.statusCode === 415
                ? 'Formato não aceito'
                : 'Requisição inválida',
      });
    }

    app.log.error({ requestId: _request.id }, 'Falha interna');
    return reply.status(500).send({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Erro interno no servidor',
    });
  });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'food-saas-api',
    timestamp: new Date().toISOString(),
  }));

  app.register(authRoutes);
  app.register(auditRoutes);
  app.register(catalogRoutes);
  app.register(inventoryRoutes);
  app.register(ordersRoutes);
  app.register(paymentsRoutes);
  app.register(cashRegisterRoutes);
  app.register(marketingRoutes);
  app.register(teamRoutes);
  app.register(tablesRoutes);
  app.register(financeRoutes);
  app.register(customersRoutes);
  app.register(courierGpsRoutes);
  app.register(masterRoutes);
  app.register(downloadsRoutes);
  app.register(saasRoutes);

  return app;
}
