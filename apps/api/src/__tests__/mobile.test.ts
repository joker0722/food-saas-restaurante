import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OAuth2Client } from 'google-auth-library';
import { featureGateService } from '../modules/saas/feature-gate.service.js';
import { buildApp } from '../app.js';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { orderService } from '../modules/orders/order.service.js';
import { requirePermission } from '../common/middleware/permissions.js';
import type { FastifyRequest } from 'fastify';

const app = buildApp();
const googleId = env.GOOGLE_CLIENT_ID;
const tenant = { id:'store', isActive:true, isOpen:true, rolePermissionsJson:{} };
beforeEach(() => {
  vi.spyOn(prisma.customerWallet,'create').mockResolvedValue({id:'guest1'} as never);
  vi.spyOn(featureGateService,'getTenantEntitlements').mockResolvedValue({isWriteBlocked:false} as never);
  vi.spyOn(prisma.tenant, 'findUnique').mockResolvedValue(tenant as never);
  vi.spyOn(prisma.tenant, 'findFirst').mockResolvedValue(tenant as never);
});
afterEach(() => { vi.restoreAllMocks(); env.GOOGLE_CLIENT_ID = googleId; });
afterAll(async () => { await app.close(); });

describe('App único', () => {
  it('aplica alterações do perfil na requisição seguinte', async () => {
    const request = { auth: { role:'COURIER', tenantId:'store' } } as FastifyRequest;
    const guard = requirePermission('access_courier_app');
    await expect(guard(request)).resolves.toBeUndefined();
    vi.mocked(prisma.tenant.findFirst).mockResolvedValue({
      ...tenant, rolePermissionsJson: { COURIER: { access_courier_app:false, view_kds:true } }
    } as never);
    await expect(guard(request)).rejects.toMatchObject({statusCode:403});
    await expect(requirePermission('view_kds')(request)).resolves.toBeUndefined();
  });

  it('permite pedir sem login pelo número, sem criar mesa com código desconhecido', async () => {
    vi.spyOn(prisma.diningTable,'findMany').mockResolvedValue([{id:'t4',code:'MESA 04',qrToken:'q'}] as never);
    const create = vi.spyOn(orderService,'createOrder').mockResolvedValue({id:'order'} as never);
    const send = (tableNumber:string) => app.inject({method:'POST',url:'/api/v1/public/store/salon-orders',
      payload:{tableNumber,items:[{productId:'food',quantity:1}]}});
    expect((await send('   ')).statusCode).toBe(400);
    expect((await send('999')).statusCode).toBe(404);
    expect((await send('4')).statusCode).toBe(201);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({tenantId:'store',channel:'TABLE',tableId:'t4'}));
  });

  it('bloqueia mesa e entrega desativadas mesmo pela API direta', async () => {
    vi.mocked(prisma.tenant.findFirst).mockResolvedValue({
      ...tenant, rolePermissionsJson:{CUSTOMER:{customer_table_qr:false,customer_delivery:false}}
    } as never);
    expect((await app.inject('/api/v1/public/store/salon-menu')).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:'/api/v1/public/store/orders',payload:{}})).statusCode).toBe(403);
  });

  it('recusa a antiga simulação por e-mail', async () => {
    const res = await app.inject({method:'POST',url:'/api/v1/public/store/customers/google',payload:{demoEmail:'client@example.org'}});
    expect(res.statusCode).toBe(400);
  });

  it('vincula pelo identificador verificado do Google e solicita os dados faltantes', async () => {
    env.GOOGLE_CLIENT_ID = 'test-client';
    const verify = vi.spyOn(OAuth2Client.prototype,'verifyIdToken').mockResolvedValue({
      getPayload: () => ({sub:'123',email:'client@example.org',email_verified:true})
    } as never);
    const wallet = vi.spyOn(prisma.customerWallet,'upsert').mockResolvedValue({id:'wallet',phone:'g_123'} as never);
    const res = await app.inject({method:'POST',url:'/api/v1/public/store/customers/google',payload:{idToken:'sample-credential-only-for-test'}});
    expect(verify).toHaveBeenCalledWith(expect.objectContaining({audience:'test-client'}));
    expect(wallet).toHaveBeenCalledWith(expect.objectContaining({where:{tenantId_googleSub:{tenantId:'store',googleSub:'123'}}}));
    expect(res.json()).toMatchObject({needsProfileCompletion:true,customer:{phone:''}});
  });
});
