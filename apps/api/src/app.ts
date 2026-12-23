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
import { masterRoutes } from './modules/platform-master/master.routes.js';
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

export function buildApp() {
  const app = Fastify({
    logger: env.NODE_ENV === 'development',
    bodyLimit: 256 * 1024, // 256 KB — mitiga abuso/DoS e Buffer Exhaustion
    connectionTimeout: 10_000, // 10s — mitiga ataques Slowloris / DDoS de conexão lenta
    requestTimeout: 15_000, // 15s — encerra requisições travadas
    keepAliveTimeout: 5_000,
    maxParamLength: 100, // limita tamanho de parâmetros de rota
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
        details: error.flatten(),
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
        message: fastifyErr.message ?? 'Requisição rejeitada',
      });
    }

    app.log.error(error);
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
