import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireRoles } from '../../common/middleware/auth.middleware.js';
import { Errors } from '../../common/errors/app-error.js';
import { env } from '../../config/env.js';

const execFileAsync = promisify(execFile);

const THERMAL_KEYWORDS = [
  'elgin',
  'epson',
  'tm-t',
  'bematech',
  'mp-4200',
  'mp4200',
  'daruma',
  'sweda',
  'tanca',
  'control id',
  'pos-80',
  'pos80',
  'pos-58',
  'thermal',
  'termica',
  'térmica',
  'receipt',
  '80mm',
  'xprinter',
  'knup',
  'generic / text',
];

function isLikelyThermalName(name: string): boolean {
  const low = name.toLowerCase();
  return THERMAL_KEYWORDS.some((kw) => low.includes(kw));
}

/**
 * Gerador ZIP minimalista (método Store, padrão PKZIP) em Node puro para
 * entregar um pacote de instalação real do App Desktop sem depender de pacotes externos.
 */
function buildZipBuffer(files: Array<{ name: string; content: string | Buffer }>): Buffer {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const dataBuf = Buffer.isBuffer(file.content)
      ? file.content
      : Buffer.from(file.content, 'utf8');
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8
    localHeader.writeUInt16LE(0, 8); // Store
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function findBuiltExe(): string | null {
  const releaseDir = path.resolve(process.cwd(), '../../apps/desktop/release');
  if (!fs.existsSync(releaseDir)) return null;
  const match = fs.readdirSync(releaseDir).find((f) => f.toLowerCase().endsWith('.exe'));
  return match ? path.join(releaseDir, match) : null;
}

function probeTcp9100(host: string, port = 9100, timeoutMs = 260): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

function validateLanPrinterTarget(host: string, port: number): void {
  if (!Number.isInteger(port) || port < 9100 || port > 9109) {
    throw Errors.badRequest('Porta inválida: impressoras térmicas usam 9100–9109');
  }
  const parts = host.trim().split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) {
    throw Errors.badRequest('IP inválido: informe um IP privado local (ex.: 192.168.0.100)');
  }
  const octets = parts.map(Number);
  if (octets.some((o) => o < 0 || o > 255)) {
    throw Errors.badRequest('IP inválido: octeto fora da faixa 0–255');
  }
  const [a, b, c, d] = octets;
  const isPrivate =
    (a === 127 && b === 0 && c === 0 && d === 1) ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31);
  if (!isPrivate) {
    throw Errors.forbidden('Apenas IPs privados da rede local são permitidos para impressão');
  }
}

const testPrintSchema = z.object({
  host: z.string().min(7).max(64),
  port: z.number().int().min(9100).max(9109).default(9100),
  text: z.string().min(1).max(16_000),
});

export async function downloadsRoutes(app: FastifyInstance) {
  /**
   * Informações sobre o pacote do App Desktop PDV/KDS disponível para download.
   */
  app.get('/api/v1/downloads/info', { preHandler: [requireAuth] }, async () => {
    const exePath = findBuiltExe();
    return {
      hasNativeExe: Boolean(exePath),
      fileName: exePath ? path.basename(exePath) : 'FoodSaaS-PDV-Cozinha-Windows.zip',
      downloadUrl: `${env.PUBLIC_API_URL}/api/v1/downloads/desktop-installer`,
      desktopStationUrl: 'http://localhost:5173',
    };
  });

  /**
   * Download REAL em 1 clique do aplicativo PDV / Cozinha KDS / Impressão para Windows.
   * Entrega o instalador .exe caso já compilado, ou o pacote completo .zip com instalador
   * de atalho na Área de Trabalho e lançador em modo aplicativo dedicado (sem abas de navegador).
   */
  app.get('/api/v1/downloads/desktop-installer', { preHandler: [requireAuth] }, async (request, reply) => {
    const exePath = findBuiltExe();
    if (exePath && fs.existsSync(exePath)) {
      const fileName = path.basename(exePath);
      const buf = fs.readFileSync(exePath);
      return reply
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Disposition', `attachment; filename="${fileName}"`)
        .send(buf);
    }

    const stationUrl =
      typeof (request.query as { url?: string })?.url === 'string' &&
      /^https?:\/\/[a-zA-Z0-9.:-]+$/.test((request.query as { url?: string }).url!)
        ? (request.query as { url?: string }).url!
        : 'http://localhost:5173';

    const launcherBat = [
      '@echo off',
      'title Food SaaS - PDV e Monitor de Cozinha KDS',
      'echo Abrindo Estacao Food SaaS (PDV, KDS e Impressora Plug and Play)...',
      'set "APP_URL=' + stationUrl + '"',
      'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (',
      '  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" --window-size=1366,820',
      '  exit /b',
      ')',
      'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (',
      '  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_URL%" --window-size=1366,820',
      '  exit /b',
      ')',
      'start "" "%APP_URL%"',
      '',
    ].join('\r\n');

    const installShortcutPs1 = [
      '$ErrorActionPreference = "Stop"',
      '$desktop = [Environment]::GetFolderPath("Desktop")',
      '$target = Join-Path $PSScriptRoot "Abrir-PDV-Cozinha-KDS.bat"',
      '$shortcutPath = Join-Path $desktop "Food SaaS - PDV e Cozinha.lnk"',
      '$wsh = New-Object -ComObject WScript.Shell',
      '$sc = $wsh.CreateShortcut($shortcutPath)',
      '$sc.TargetPath = $target',
      '$sc.WorkingDirectory = $PSScriptRoot',
      '$sc.Description = "Food SaaS - PDV, KDS de Cozinha e Impressao Termica"',
      '$sc.Save()',
      'Write-Host "Atalho criado com sucesso na Area de Trabalho!" -ForegroundColor Green',
      'Start-Process $target',
      '',
    ].join('\r\n');

    const installBat = [
      '@echo off',
      'echo Instalando atalho do Food SaaS PDV e Cozinha na Area de Trabalho...',
      'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Criar-Atalho-Desktop.ps1"',
      'pause',
      '',
    ].join('\r\n');

    const readmeTxt = [
      '============================================================',
      '  FOOD SAAS - APLICATIVO PDV, MONITOR KDS E IMPRESSORA',
      '============================================================',
      '',
      'COMO INSTALAR NO COMPUTADOR DO CAIXA OU COZINHA:',
      '1. Extraia todos os arquivos desta pasta .ZIP para uma pasta fixa',
      '   (por exemplo: C:\\FoodSaaS\\).',
      '2. Clique duas vezes em "1-Instalar-No-Windows.bat".',
      '   -> Ele cria o atalho "Food SaaS - PDV e Cozinha" na Area de Trabalho',
      '      e ja abre o aplicativo em janela dedicada (sem barras de navegador).',
      '3. Conecte sua impressora termica (USB ou Cabo de Rede RJ45):',
      '   -> Na aba "Impress.", o sistema detecta e adiciona automaticamente!',
      '',
      `Endereco configurado da Estacao: ${stationUrl}`,
      '',
    ].join('\r\n');

    const zipBuffer = buildZipBuffer([
      { name: 'FoodSaaS-PDV-Cozinha/1-Instalar-No-Windows.bat', content: installBat },
      { name: 'FoodSaaS-PDV-Cozinha/Abrir-PDV-Cozinha-KDS.bat', content: launcherBat },
      { name: 'FoodSaaS-PDV-Cozinha/Criar-Atalho-Desktop.ps1', content: installShortcutPs1 },
      { name: 'FoodSaaS-PDV-Cozinha/LEIA-ME.txt', content: readmeTxt },
    ]);

    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', 'attachment; filename="FoodSaaS-PDV-Cozinha-Windows.zip"')
      .send(zipBuffer);
  });

  /**
   * Auto-Detecção Plug & Play de Impressoras (Windows USB/Spooler + Rede Local TCP 9100).
   */
  app.get(
    '/api/v1/printers/discover',
    {
      preHandler: [requireAuth, requireRoles(['OWNER', 'MANAGER', 'CASHIER', 'KITCHEN'])],
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async () => {
      const discovered: Array<{
        id: string;
        name: string;
        connection: 'USB_SYSTEM' | 'NETWORK_ESCPOS';
        deviceName?: string;
        host?: string;
        port?: number;
        isDefault?: boolean;
        isLikelyThermal: boolean;
        statusLabel: string;
      }> = [];

      // 1. Detecta impressoras conectadas no Windows (USB / Spooler) via comando fixo seguro
      if (process.platform === 'win32') {
        try {
          const { stdout } = await execFileAsync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              'Get-Printer | Select-Object Name,DriverName,PortName,Default | ConvertTo-Json -Compress',
            ],
            { timeout: 4000, windowsHide: true }
          );
          if (stdout.trim()) {
            const parsed = JSON.parse(stdout.trim());
            const list = Array.isArray(parsed) ? parsed : [parsed];
            for (const p of list) {
              const name = String(p?.Name ?? '');
              const low = name.toLowerCase();
              if (
                !name ||
                low.includes('microsoft print to pdf') ||
                low.includes('onenote') ||
                low.includes('xps document') ||
                low.includes('fax')
              ) {
                continue;
              }
              discovered.push({
                id: `usb:${name}`,
                name,
                connection: 'USB_SYSTEM',
                deviceName: name,
                isDefault: Boolean(p?.Default),
                isLikelyThermal:
                  isLikelyThermalName(name) || isLikelyThermalName(String(p?.DriverName ?? '')),
                statusLabel: `USB / Windows (${String(p?.PortName ?? 'Local')})`,
              });
            }
          }
        } catch {
          // Ignora se spooler não estiver disponível
        }
      }

      // 2. Varre sub-rede privada local (/24) na porta TCP 9100 (impressoras Ethernet ESC/POS)
      const interfaces = os.networkInterfaces();
      const prefixes = new Set<string>();
      for (const entries of Object.values(interfaces)) {
        if (!entries) continue;
        for (const iface of entries) {
          if (iface.family !== 'IPv4' || iface.internal) continue;
          const parts = iface.address.split('.');
          const a = Number(parts[0]);
          const b = Number(parts[1]);
          if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) {
            prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
          }
        }
      }

      for (const prefix of Array.from(prefixes).slice(0, 1)) {
        const hosts = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);
        const batchSize = 36;
        for (let i = 0; i < hosts.length; i += batchSize) {
          const batch = hosts.slice(i, i + batchSize);
          const results = await Promise.all(
            batch.map(async (host) => ({ host, open: await probeTcp9100(host, 9100, 220) }))
          );
          for (const r of results) {
            if (r.open) {
              discovered.push({
                id: `net:${r.host}:9100`,
                name: `Impressora Térmica Rede (${r.host})`,
                connection: 'NETWORK_ESCPOS',
                host: r.host,
                port: 9100,
                isLikelyThermal: true,
                statusLabel: 'Online na Rede Local (ESC/POS TCP 9100)',
              });
            }
          }
        }
      }

      discovered.sort((a, b) => Number(b.isLikelyThermal) - Number(a.isLikelyThermal));
      return { printers: discovered };
    }
  );

  /**
   * Envia cupom ESC/POS direto para impressora de rede LAN (TCP 9100) validada.
   */
  app.post(
    '/api/v1/printers/test-print',
    {
      preHandler: [requireAuth, requireRoles(['OWNER', 'MANAGER', 'CASHIER', 'KITCHEN'])],
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (request) => {
      const body = testPrintSchema.parse(request.body);
      validateLanPrinterTarget(body.host, body.port);

      const safeText = body.text
        .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
        .slice(0, 32_768);
      const buffer = Buffer.concat([
        Buffer.from([0x1b, 0x40]),
        Buffer.from(`${safeText}\n\n\n\n`, 'utf8'),
        Buffer.from([0x1d, 0x56, 0x42, 0x00]),
      ]);

      await new Promise<void>((resolve, reject) => {
        const socket = new net.Socket();
        socket.setTimeout(3500);
        socket.connect(body.port, body.host, () => {
          socket.write(buffer, () => {
            socket.end();
            resolve();
          });
        });
        socket.once('timeout', () => {
          socket.destroy();
          reject(Errors.badRequest(`Timeout ao conectar na impressora ${body.host}:${body.port}`));
        });
        socket.once('error', () => {
          reject(Errors.badRequest(`Não foi possível conectar na impressora ${body.host}:${body.port}`));
        });
      });

      return { printed: true, target: `${body.host}:${body.port}` };
    }
  );
}
