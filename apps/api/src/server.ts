import { maintenance } from './jobs/backup.js';
import { buildApp } from './app.js';
import { env } from './config/env.js';
import { startPixExpirationJob } from './jobs/pix-expiration.job.js';

async function bootstrap() {
  const app = buildApp();
  const timer=maintenance();
  const expirationTimer = startPixExpirationJob(60_000);

  const shutdown = async () => {
    clearInterval(expirationTimer);clearInterval(timer);
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: env.PORT, host: env.HOST });
  console.log(`🚀 MesaFlow API (by WOW Systems) rodando em http://${env.HOST}:${env.PORT} (Pix: ${env.PIX_PROVIDER})`);
}

bootstrap().catch((err) => {
  console.error('❌ Falha ao iniciar API:', err);
  process.exit(1);
});
