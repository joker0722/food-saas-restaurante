import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { TOTP, Secret } from 'otpauth';
import { z } from 'zod';
import { requireAuth } from '../../common/middleware/auth.middleware.js';
import { Errors } from '../../common/errors/app-error.js';
import { prisma } from '../../config/prisma.js';

function seal(id: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.MFA_KEY!, 'hex'), iv);
  cipher.setAAD(Buffer.from(id));
  return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]).toString(
    'base64',
  );
}
function read(id: string, encrypted: string) {
  const buf = Buffer.from(encrypted, 'base64');
  const cipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(process.env.MFA_KEY!, 'hex'),
    buf.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(buf.subarray(-16));
  return Buffer.concat([cipher.update(buf.subarray(12, -16)), cipher.final()]).toString();
}
function verify(secret: string, token: string) {
  const otp = new TOTP({ secret: Secret.fromBase32(secret) });
  const timestamp = Date.now();
  const d = otp.validate({ token, timestamp, window: 1 });
  if (d === null) throw Errors.unauthorized('Código inválido');
  return Math.floor(timestamp / 30000) + d;
}
export async function checkOtp(id: string, encrypted: string, token: string) {
  const counter = verify(read(id, encrypted), token);
  const r = await prisma.user.updateMany({
    where: { id, otpSecret: encrypted, OR: [{ otpCounter: null }, { otpCounter: { lt: counter } }] },
    data: { otpCounter: counter },
  });
  if (!r.count) throw Errors.unauthorized('Aguarde o próximo código');
}
export function sessionRoutes(app: FastifyInstance) {
  const opts = { preHandler: [requireAuth], config: { rateLimit: { max: 8, timeWindow: '5 minutes' } } };
  app.get('/api/v1/auth/devices', { preHandler: [requireAuth] }, async (req) => {
    const a = req.auth!;
    const devices = await prisma.refreshToken.findMany({
      where: { userId: a.userId, tenantId: a.tenantId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, device: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: a.userId },
      select: { otpSecret: true },
    });
    return { devices, current: a.sessionId, mfa: !!user.otpSecret };
  });
  app.delete('/api/v1/auth/devices/:id', { preHandler: [requireAuth] }, async (req) => {
    const a = req.auth!,
      { id } = req.params as { id: string };
    if (id === a.sessionId) throw Errors.conflict('Use Sair neste aparelho');
    await prisma.refreshToken.updateMany({
      where: { id, tenantId: a.tenantId, userId: a.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  });
  app.post('/api/v1/auth/mfa', opts, async (req, res) => {
    res.header('Cache-Control', 'no-store');
    const a = req.auth!;
    if (!['OWNER', 'MANAGER'].includes(a.role)) throw Errors.unauthorized();
    const b = z
      .object({
        password: z.string().max(200),
        otp: z.string().length(6).optional(),
        challenge: z.string().max(512).optional(),
      })
      .parse(req.body);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: a.userId } });
    if (!(await bcrypt.compare(b.password, u.passwordHash)))
      throw Errors.unauthorized('Senha incorreta');
    if (u.otpSecret) {
      if (!b.otp) throw Errors.unauthorized('Falta o código');
      await checkOtp(u.id, u.otpSecret, b.otp);
      await prisma.user.update({
        where: { id: u.id, otpSecret: u.otpSecret },
        data: { otpSecret: null, otpCounter: null },
      });
    } else if (!b.challenge) {
      const t = new TOTP({ issuer: 'Food SaaS', label: u.email, secret: new Secret({ size: 20 }) });
      return { uri: t.toString(), challenge: seal(a.sessionId!, Date.now() + '|' + t.secret.base32) };
    } else {
      let raw;
      try {
        raw = read(a.sessionId!, b.challenge);
      } catch {
        throw Errors.unauthorized();
      }
      const [ts, secret] = raw.split('|');
      if (!b.otp || Date.now() - Number(ts) > 300000) throw Errors.unauthorized('Configure novamente');
      const otpCounter = verify(secret, b.otp);
      await prisma.user.update({
        where: { id: u.id, otpSecret: null },
        data: { otpSecret: seal(u.id, secret), otpCounter },
      });
    }
    await prisma.refreshToken.updateMany({
      where: { userId: u.id, id: { not: a.sessionId }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  });
}
