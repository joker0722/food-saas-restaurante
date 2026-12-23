// Cria configurações novas somente em instalações sem arquivos .env.
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { randomBytes, randomInt } = require('node:crypto');
const { generateVAPIDKeys } = require(require.resolve('web-push', { paths: [require('node:path').resolve('apps/api')] }));
const files = ['.env', 'apps/api/.env'];
if (files.some(existsSync)) {
  console.error('Já existe um .env. Nenhum arquivo foi alterado. Compare com .env.example.');
  process.exit(1);
}
const hex = () => randomBytes(32).toString('hex');
const pg = hex();
const vapid = generateVAPIDKeys();
const values = {
  POSTGRES_PASSWORD: pg,
  DATABASE_URL: 'postgresql://postgres:' + pg + '@localhost:5432/food_saas?schema=public',
  JWT_SECRET: hex(),
  PLATFORM_ADMIN_KEY: hex(),
  SEED_PASSWORD: randomBytes(16).toString('hex'),
  SEED_MANAGER_PIN: String(randomInt(1000, 10000)),
  BACKUP_KEY: hex(),
  MFA_KEY: hex(),
  VAPID_PUBLIC: vapid.publicKey,
  VAPID_PRIVATE: vapid.privateKey,
  HOST: '127.0.0.1',
};
const env = readFileSync('.env.example', 'utf8').replace(/^([A-Z_]+)=.*$/gm,
  (line, key) => Object.hasOwn(values, key) ? key + '=' + JSON.stringify(values[key]) : line);
for (const file of files) writeFileSync(file, env, { flag: 'wx', mode: 0o600 });
console.log('Configuração local criada. Consulte SEED_PASSWORD e SEED_MANAGER_PIN em apps/api/.env.');
