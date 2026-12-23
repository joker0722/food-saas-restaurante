import type { AuthUserDTO, ThermalReceiptDTO } from '@food-saas/shared';

export interface DiscoveredPrinterDTO {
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

export interface DesktopPrinterConfig {
  mode: 'VIRTUAL' | 'NETWORK_ESCPOS' | 'SYSTEM_USB';
  host: string;
  port: number;
  deviceName?: string;
  columns: 42 | 48;
  autoPrintOnOrder: boolean;
  autoDetectEnabled?: boolean;
  stationPrinters?: Partial<
    Record<'CHAPA' | 'FRITADEIRA' | 'BEBIDAS' | 'MONTAGEM', { host: string; port: number }>
  >;
}

declare global {
  interface Window {
    desktopAPI?: {
      isElectron: boolean;
      getPrinterConfig: () => Promise<DesktopPrinterConfig>;
      savePrinterConfig: (
        config: DesktopPrinterConfig
      ) => Promise<{ saved: boolean; config: DesktopPrinterConfig }>;
      discoverPrinters: () => Promise<{
        printers: DiscoveredPrinterDTO[];
        autoAttached: DiscoveredPrinterDTO | null;
        config: DesktopPrinterConfig;
      }>;
      onPrinterAutoConnected: (
        cb: (payload: { printer: DiscoveredPrinterDTO; config: DesktopPrinterConfig }) => void
      ) => () => void;
      printReceipt: (
        receipt: ThermalReceiptDTO
      ) => Promise<{ printed: boolean; mode: string; previewText: string }>;
      toggleFullscreen: () => Promise<boolean>;
    };
  }
}

export const API_URL =
  import.meta.env.VITE_API_URL ??
  localStorage.getItem('desktop_api_url') ??
  'http://localhost:3333';

export function getToken(): string | null {
  return localStorage.getItem('desktop_token');
}

export function getStoredUser(): AuthUserDTO | null {
  const raw = localStorage.getItem('desktop_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUserDTO;
  } catch {
    return null;
  }
}

export function saveAuth(token: string, user: AuthUserDTO) {
  localStorage.setItem('desktop_token', token);
  localStorage.setItem('desktop_user', JSON.stringify(user));
}

export function clearAuth() {
  localStorage.removeItem('desktop_token');
  localStorage.removeItem('desktop_user');
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const baseUrl = localStorage.getItem('desktop_api_url') ?? API_URL;
  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: `Erro HTTP ${res.status}` }));
    if(path==='/api/v1/auth/login'&&err.message==='Informe o código do autenticador'){
      const otp=window.prompt('Código de 6 dígitos do autenticador');
      if(otp)return apiRequest<T>(path,{...options,body:JSON.stringify({...JSON.parse(String(options.body)),otp})});
    }
    throw new Error(err.message ?? `Erro HTTP ${res.status}`);
  }

  return res.json() as Promise<T>;
}

/**
 * Alerta sonoro curto e distinto via Web Audio API quando chega pedido novo no KDS.
 */
export function playNewOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [587.33, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.18, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.26);
    });
  } catch {
    // Ignora se autoplay estiver bloqueado antes de interação
  }
}

export function browserFormatReceipt(receipt: ThermalReceiptDTO): string {
  const hr = '------------------------------------------';
  const lines = [
    receipt.tenantName.toUpperCase(),
    receipt.type === 'KITCHEN'
      ? `*** COMANDA COZINHA (${receipt.station ?? 'GERAL'}) ***`
      : '*** CUPOM NAO FISCAL ***',
    hr,
    `PEDIDO #${receipt.orderNumber} | CANAL: ${receipt.channel}`,
    receipt.customerName ? `CLIENTE: ${receipt.customerName}` : '',
    hr,
    receipt.notes||'',
    ...receipt.items.flatMap((it) => [
      `${it.quantity}x ${it.name}`,
      ...it.modifiers.map((m) => `  ${m.type === 'REMOVAL' ? '[!]' : '+'} ${m.name}`),
      it.notes ? `  OBS: ${it.notes}` : '',
    ]),
    hr,
    `TOTAL: R$ ${(receipt.totalCents / 100).toFixed(2).replace('.', ',')}`,
    hr,
  ].filter(Boolean);
  return lines.join('\n');
}

export function loadBrowserPrinterConfig(): DesktopPrinterConfig {
  const fallback: DesktopPrinterConfig = {
    mode: 'VIRTUAL',
    host: '192.168.0.100',
    port: 9100,
    deviceName: '',
    columns: 42,
    autoPrintOnOrder: true,
    autoDetectEnabled: true,
  };
  try {
    const raw = localStorage.getItem('desktop_printer_config');
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function triggerBrowser80mmPrint(text: string) {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    doc.write(
      `<!doctype html><html><head><style>@page{size:80mm auto;margin:0}body{margin:0;padding:4mm;font-family:'Courier New',monospace;font-size:11px;line-height:1.25;white-space:pre-wrap;color:#000}</style></head><body>${escaped}</body></html>`
    );
    doc.close();
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  }
  setTimeout(() => iframe.remove(), 2500);
}

export async function printOrPreviewReceipt(
  receipt: ThermalReceiptDTO
): Promise<{ printed: boolean; mode: string; previewText: string }> {
  if (window.desktopAPI) {
    return window.desktopAPI.printReceipt(receipt);
  }
  const cfg = loadBrowserPrinterConfig();
  const previewText = browserFormatReceipt(receipt);

  if (cfg.mode === 'NETWORK_ESCPOS' && cfg.host) {
    try {
      await apiRequest('/api/v1/printers/test-print', {
        method: 'POST',
        body: JSON.stringify({ host: cfg.host, port: cfg.port || 9100, text: previewText }),
      });
      return { printed: true, mode: `NETWORK_ESCPOS (${cfg.host}:${cfg.port})`, previewText };
    } catch {
      // fallback para preview
    }
  } else if (cfg.mode === 'SYSTEM_USB') {
    triggerBrowser80mmPrint(previewText);
    return { printed: true, mode: `SYSTEM_USB (${cfg.deviceName || 'Impressora Padrão'})`, previewText };
  }

  return {
    printed: true,
    mode: 'BROWSER_VIRTUAL',
    previewText,
  };
}
