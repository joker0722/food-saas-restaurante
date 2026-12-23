import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { getCustomerFromRequest, signCustomerToken } from '../modules/customers/customers.routes.js';
import type { FastifyRequest } from 'fastify';

const app = buildApp();
app.get('/api/v1/test-private', async () => ({ ok: true }));
app.get('/api/v1/public/test-unlisted', async () => ({ ok: true }));
app.get('/api/v1/master/test-private', async () => ({ ok: true }));
const originalKey = env.PLATFORM_ADMIN_KEY;
afterEach(() => {
  vi.restoreAllMocks();
  env.PLATFORM_ADMIN_KEY = originalKey;
});
afterAll(async () => {
  await app.close();
});

describe('Controles de acesso da API', () => {
  it.each([
    'test-private',
    'public/test-unlisted',
    'master/test-private',
    'orders',
    'audit-logs',
    'downloads/info',
    'downloads/desktop-installer',
    'auth/me',
    'finance/dre',
  ])('exige sessão em %s', async (path) => {
    const res = await app.inject('/api/v1/' + path);
    expect(res.statusCode).toBe(401);
  });
  it('mantém a saúde do serviço disponível sem autenticação', async () => {
    expect((await app.inject('/health')).statusCode).toBe(200);
  });
  it('rejeita sessão de cliente de outra loja', () => {
    const token = signCustomerToken({
      type: 'CUSTOMER',
      tenantId: 'a',
      walletId: 'abc',
      phone: '000000000',
    });
    const req = { headers: {}, cookies: { fs_cust: token } } as unknown as FastifyRequest;
    expect(getCustomerFromRequest(req, 'a').walletId).toBe('abc');
    expect(() => getCustomerFromRequest(req, 'b')).toThrow();
  });
  it('mantém o master desativado sem configuração explícita', async () => {
    env.PLATFORM_ADMIN_KEY = '';
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/master/login',
      payload: { masterKey: 'test-only' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('PLATFORM_ADMIN_KEY');
  });
  it('revoga a sessão master ao sair e não devolve o token no JSON', async () => {
    env.PLATFORM_ADMIN_KEY = 'test-only-local-session';
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/master/login',
      payload: { masterKey: env.PLATFORM_ADMIN_KEY },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ authenticated: true });
    const cookies = { fs_master: res.cookies.find((c) => c.name === 'fs_master')!.value };
    const me = () => app.inject({ url: '/api/v1/master/me', cookies });
    expect((await me()).statusCode).toBe(200);
    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/master/logout',
      cookies,
      headers: { origin: 'http://localhost:3000' },
    });
    expect(logout.statusCode).toBe(200);
    expect((await me()).statusCode).toBe(401);
  });
  it('protege mutações com cookie mesmo com cabeçalho adicional', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      cookies: { fs_refresh: 'test' },
      headers: { origin: 'https://example.invalid', authorization: 'Bearer test' },
    });
    expect(res.statusCode).toBe(403);
  });
  it('não inclui o valor recebido em erros de JSON ou rota', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{"sensitive-demo":',
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('sensitive-demo');
    expect((await app.inject('/missing/sensitive-demo')).body).not.toContain('sensitive-demo');
  });
  it('recusa arquivos e requisições grandes', async () => {
    const url = '/api/v1/auth/login';
    const file = await app.inject({
      method: 'POST',
      url,
      headers: { 'content-type': 'multipart/form-data; boundary=test' },
      payload: 'test',
    });
    expect(file.statusCode).toBe(415);
    const large = await app.inject({ method: 'POST', url, payload: { field: 'x'.repeat(262145) } });
    expect(large.statusCode).toBe(413);
  });
  it('limita o simulador Pix ao pedido correspondente ao link', async () => {
    const lookup = vi.spyOn(prisma.payment, 'findFirst').mockResolvedValue(null);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/dev/pix/demo/simulate',
      payload: { trackingToken: 'link-teste' },
    });
    expect(res.statusCode).toBe(404);
    expect(lookup).toHaveBeenCalledWith({
      where: { id: 'demo', order: { trackingToken: 'link-teste' } },
    });
  });
});
