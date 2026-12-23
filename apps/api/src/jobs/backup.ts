import { Client } from 'pg';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdir, readFile, writeFile, rename, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { prisma } from '../config/prisma.js';

const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
const key = () => Buffer.from(process.env.BACKUP_KEY ?? '', 'hex');
type Dump = { name: string; rows: string; count: number }[];
function encrypt(tables: Dump) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', key(), iv);
  return Buffer.concat([iv, c.update(gzipSync(JSON.stringify(tables))), c.final(), c.getAuthTag()]);
}
export async function verify(file: string) {
  const b = await readFile(file);
  const c = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  c.setAuthTag(b.subarray(-16));
  const tables: Dump = JSON.parse(
    gunzipSync(Buffer.concat([c.update(b.subarray(12, -16)), c.final()])).toString(),
  );
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const { name, rows, count } of tables) {
      const t = quote(name),
        tmp = quote('restore_' + name);
      await client.query(
        'CREATE TEMP TABLE ' +
          tmp +
          ' (LIKE public.' +
          t +
          ' INCLUDING CONSTRAINTS INCLUDING INDEXES) ON COMMIT DROP',
      );
      const r = await client.query(
        'INSERT INTO ' + tmp + ' SELECT * FROM json_populate_recordset(NULL::public.' + t + ',$1::json)',
        [rows],
      );
      if (r.rowCount !== count) throw Error('Contagem inválida em ' + name);
    }
    await client.query('ROLLBACK');
    return tables.length;
  } finally {
    await client.end();
  }
}
export async function dailyBackup() {
  const dir = resolve('private-backups');
  const file = resolve(dir, new Date().toISOString().slice(0, 10) + '.enc');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (
    await access(file).then(
      () => true,
      () => false,
    )
  )
    return file;
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  const tables: Dump = [];
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const list = await client.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
    );
    if (!list.rows.length) throw Error('Banco vazio');
    for (const { tablename: name } of list.rows) {
      const {
        rows: [row],
      } = await client.query(
        "SELECT count(*)::int AS count,coalesce(json_agg(t)::text,'[]') AS rows FROM public." +
          quote(name) +
          ' AS t',
      );
      tables.push({ name, ...row });
    }
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
  await writeFile(file + '.pending', encrypt(tables), { mode: 0o600 });
  await verify(file + '.pending');
  await rename(file + '.pending', file);
  return file;
}
export function maintenance() {
  let busy = false;
  async function run() {
    if (busy) return;
    busy = true;
    try {
      const cut = new Date(Date.now() - 15 * 60000);
      await prisma.courier.updateMany({
        where: { lastLocationAt: { lt: cut } },
        data: { currentLat: null, currentLng: null, lastLocationAt: null },
      });
      await prisma.order.updateMany({
        where: { courierLocationUpdatedAt: { lt: cut } },
        data: { courierLat: null, courierLng: null, courierLocationUpdatedAt: null },
      });
      await prisma.pushDevice.deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - 7 * 86400000) } },
      });
      if (process.env.BACKUP_KEY) await dailyBackup();
    } catch (e) {
      console.error('Falha na manutenção local', (e as Error).name);
    } finally {
      busy = false;
    }
  }
  void run();
  return setInterval(run, 300000);
}
