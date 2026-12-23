import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const DEFAULT_DEV_JWT_SECRET = randomBytes(48).toString('base64url');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3333),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().default('postgresql://localhost:5432/food_saas?schema=public'),
  JWT_SECRET: z.string().min(16).default(DEFAULT_DEV_JWT_SECRET),
  CORS_ORIGIN: z.string().default('http://localhost:3000,http://localhost:5173'),
  PIX_PROVIDER: z.enum(['SIMULATOR', 'MERCADOPAGO']).default('SIMULATOR'),
  PIX_EXPIRATION_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  MERCADOPAGO_ACCESS_TOKEN: z.string().optional().default(''),
  MERCADOPAGO_WEBHOOK_SECRET: z.string().optional().default(''),
  PLATFORM_ADMIN_KEY: z.string().optional().default(''),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  PUBLIC_API_URL: z.string().default('http://localhost:3333'),
});

const parsed = envSchema.parse(process.env);

if (parsed.NODE_ENV === 'production') {
  if (!/^[a-f0-9]{64}$/i.test(process.env.BACKUP_KEY ?? '') ||
      !/^[a-f0-9]{64}$/i.test(process.env.MFA_KEY ?? '') ||
      process.env.BACKUP_KEY?.toLowerCase() === process.env.MFA_KEY?.toLowerCase()) {
    throw new Error('Defina chaves distintas de 32 bytes em hexadecimal para BACKUP_KEY e MFA_KEY.');
  }
  if (parsed.PLATFORM_ADMIN_KEY && parsed.PLATFORM_ADMIN_KEY.trim().length < 32) {
    throw new Error('Configure uma chave Master de pelo menos 32 caracteres ou desative o painel.');
  }
  if (parsed.JWT_SECRET === DEFAULT_DEV_JWT_SECRET || parsed.JWT_SECRET.length < 32) {
    throw new Error(
      'SECURITY ERROR: JWT_SECRET precisa ser definido com no mínimo 32 caracteres aleatórios em produção.'
    );
  }
  if (parsed.PIX_PROVIDER === 'MERCADOPAGO' && !parsed.MERCADOPAGO_WEBHOOK_SECRET) {
    throw new Error(
      'SECURITY ERROR: MERCADOPAGO_WEBHOOK_SECRET é obrigatório quando PIX_PROVIDER=MERCADOPAGO em produção.'
    );
  }
}

export const env = parsed;
