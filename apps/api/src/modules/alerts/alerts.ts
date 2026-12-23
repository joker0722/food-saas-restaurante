import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import * as push from 'web-push';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { tenantPermissions } from '../../common/middleware/permissions.js';
import { Errors } from '../../common/errors/app-error.js';
import { ORDER_STATUS_LABELS } from '@food-saas/shared';
const env = process.env;
const body = z.object({
  endpoint: z
    .string()
    .max(1500)
    .url()
    .refine((s) => {
      const u = new URL(s);
      return (
        u.protocol === 'https:' &&
        !u.port &&
        !u.username &&
        !u.password &&
        ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(
          u.hostname,
        )
      );
    }),
  keys: z.object({ auth: z.string().max(60), p256dh: z.string().max(150) }),
});
export function alertRoutes(app: FastifyInstance) {
  app.get('/api/v1/public/push-key', async () => ({ key: env.VAPID_PUBLIC }));
  for (const staff of [true, false]) {
    app.post(
      staff ? '/api/v1/auth/alerts' : '/api/v1/public/orders/track/:token/alerts',
      {
        preHandler: staff ? [requireAuth] : [],
        config: { rateLimit: { max: 15, timeWindow: '5 minutes' } },
      },
      async (req) => {
        const { endpoint, keys } = body.parse(req.body);
        const order = staff
          ? null
          : await prisma.order.findUnique({
              where: { trackingToken: (req.params as { token: string }).token },
            });
        if (!staff && !order) throw Errors.notFound('Pedido não encontrado');
        const scope = staff ? 'session:' + req.auth!.sessionId : 'order:' + order!.id;
        const data = {
          endpoint,
          scope,
          keys,
          tenantId: req.auth?.tenantId ?? order!.tenantId,
          userId: req.auth?.userId,
          orderId: order?.id,
        };
        await prisma.pushDevice.upsert({
          where: { endpoint_scope: { endpoint, scope } },
          create: data,
          update: { keys },
        });
        return { ok: true };
      },
    );
  }
}
const recent = new Map<string, string>();
export async function notify(id: string) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order || recent.get(id) === order.status) return;
  if (recent.size >= 5000) recent.clear();
  recent.set(id, order.status);
  const label = ORDER_STATUS_LABELS[order.status];
  const { tenantId, status } = order;
  const phone = order.customerPhone?.replace(/\D/g, '') ?? '';
  if (
    order.whatsappOptIn &&
    env.WA_TOKEN &&
    env.WA_PHONE_ID &&
    env.WA_TEMPLATE &&
    env.WA_VERSION &&
    /^(55)?\d{10,11}$/.test(phone)
  ) {
    void fetch('https://graph.facebook.com/' + env.WA_VERSION + '/' + env.WA_PHONE_ID + '/messages', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + env.WA_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phone.length <= 11 ? '55' + phone : phone,
        type: 'template',
        template: {
          name: env.WA_TEMPLATE,
          language: { code: 'pt_BR' },
          components: [
            {
              type: 'body',
              parameters: [String(order.number), label].map((text) => ({ type: 'text', text })),
            },
          ],
        },
      }),
    })
      .then((r) => {
        if (!r.ok) console.warn('WhatsApp', r.status);
      })
      .catch(() => console.warn('WhatsApp indisponível'));
  }
  if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return;
  const devices = await prisma.pushDevice.findMany({
    where: { tenantId, OR: [{ orderId: id }, { userId: { not: null } }] },
  });
  const matrix = await tenantPermissions(tenantId);
  await Promise.all(
    devices.map(async (d) => {
      if (d.userId) {
        const row = await prisma.refreshToken.findFirst({
          where: {
            id: d.scope.slice(8),
            userId: d.userId,
            tenantId,
            expiresAt: { gt: new Date() },
            revokedAt: null,
            user: { isActive: true },
          },
          select: { user: { select: { role: true } } },
        });
        if (!row) {
          await prisma.pushDevice.deleteMany({ where: { id: d.id } });
          return;
        }
        const role = row.user.role;
        const key =
          status === 'READY' && order.channel === 'DELIVERY' ? 'access_courier_app' : 'view_kds';
        if (
          !['READY', 'IN_KITCHEN', 'PAID', 'CANCELED'].includes(status) ||
          (role !== 'OWNER' && !matrix[role][key])
        )
          return;
      }
      try {
        await push.sendNotification(
          { endpoint: d.endpoint, keys: d.keys as { auth: string; p256dh: string } },
          JSON.stringify({
            title: 'Pedido #' + order.number,
            body: label,
            path: d.userId ? '/hub' : '/pedido/' + order.trackingToken,
          }),
          {
            TTL: 600,
            timeout: 6000,
            vapidDetails: {
              subject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
              publicKey: env.VAPID_PUBLIC!,
              privateKey: env.VAPID_PRIVATE!,
            },
          },
        );
      } catch (e) {
        if ([404, 410].includes((e as { statusCode: number }).statusCode))
          await prisma.pushDevice.deleteMany({ where: { id: d.id } });
      }
    }),
  );
  if (status === 'COMPLETED' || status === 'CANCELED')
    await prisma.pushDevice.deleteMany({ where: { orderId: id } });
}
