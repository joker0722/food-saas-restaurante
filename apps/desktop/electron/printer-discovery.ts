import net from 'node:net';
import os from 'node:os';
import type { WebContents } from 'electron';

export interface DiscoveredPrinter {
  id: string;
  name: string;
  connection: 'USB_SYSTEM' | 'NETWORK_ESCPOS';
  deviceName?: string;
  host?: string;
  port?: number;
  isDefault?: boolean;
  isLikelyThermal: boolean;
  statusLabel: string;
}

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

function isThermalName(name: string): boolean {
  const low = name.toLowerCase();
  return THERMAL_KEYWORDS.some((kw) => low.includes(kw));
}

/**
 * Descobre automaticamente todas as impressoras conectadas via USB / Spooler do Windows/SO.
 */
export async function discoverSystemPrinters(
  webContents: WebContents
): Promise<DiscoveredPrinter[]> {
  try {
    const printers = await webContents.getPrintersAsync();
    return printers
      .filter((p) => {
        const low = p.name.toLowerCase();
        // Ignora impressoras virtuais de PDF/Fax do Windows
        return (
          !low.includes('microsoft print to pdf') &&
          !low.includes('onenote') &&
          !low.includes('xps document') &&
          !low.includes('fax')
        );
      })
      .map((p) => ({
        id: `usb:${p.name}`,
        name: p.displayName || p.name,
        connection: 'USB_SYSTEM' as const,
        deviceName: p.name,
        isDefault: p.isDefault,
        isLikelyThermal: isThermalName(p.name) || isThermalName(p.displayName || ''),
        statusLabel: p.isDefault ? 'Conectada (Padrão do Sistema)' : 'Conectada no Computador',
      }))
      .sort((a, b) => Number(b.isLikelyThermal) - Number(a.isLikelyThermal));
  } catch {
    return [];
  }
}

function probeTcp9100(host: string, port = 9100, timeoutMs = 280): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

function getLocalPrivateSubnets(): string[] {
  const interfaces = os.networkInterfaces();
  const prefixes = new Set<string>();

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const iface of entries) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      const parts = iface.address.split('.');
      if (parts.length !== 4) continue;
      const a = Number(parts[0]);
      const b = Number(parts[1]);
      const isPrivate =
        a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
      if (isPrivate) {
        prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
      }
    }
  }
  return Array.from(prefixes).slice(0, 2);
}

/**
 * Varre a rede local privada (/24) na porta padrão TCP 9100 para identificar
 * automaticamente impressoras térmicas Ethernet (Elgin, Epson, Bematech) conectadas no roteador.
 */
export async function discoverNetworkEscPosPrinters(): Promise<DiscoveredPrinter[]> {
  const subnets = getLocalPrivateSubnets();
  const found: DiscoveredPrinter[] = [];

  for (const prefix of subnets) {
    const hosts = Array.from({ length: 254 }, (_, idx) => `${prefix}.${idx + 1}`);
    const batchSize = 32;
    for (let i = 0; i < hosts.length; i += batchSize) {
      const batch = hosts.slice(i, i + batchSize);
      const checks = await Promise.all(
        batch.map(async (host) => ({ host, open: await probeTcp9100(host, 9100, 260) }))
      );
      for (const res of checks) {
        if (res.open) {
          found.push({
            id: `net:${res.host}:9100`,
            name: `Impressora Térmica Rede (${res.host})`,
            connection: 'NETWORK_ESCPOS',
            host: res.host,
            port: 9100,
            isLikelyThermal: true,
            statusLabel: 'Online na Rede Local (ESC/POS TCP 9100)',
          });
        }
      }
    }
  }

  return found;
}
