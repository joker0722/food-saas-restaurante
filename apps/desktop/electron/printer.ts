import net from 'node:net';

export interface PrinterTarget {
  host: string;
  port: number;
}

export interface PrinterConfig {
  mode: 'VIRTUAL' | 'NETWORK_ESCPOS' | 'SYSTEM_USB';
  host: string;
  port: number;
  deviceName?: string;
  columns: 42 | 48;
  autoPrintOnOrder: boolean;
  autoDetectEnabled?: boolean;
  stationPrinters?: Partial<Record<'CHAPA' | 'FRITADEIRA' | 'BEBIDAS' | 'MONTAGEM', PrinterTarget>>;
}

export interface PrintableReceipt {
  type: 'CUSTOMER' | 'KITCHEN';
  station?: string;
  tenantName: string;
  orderNumber: number;
  channel: string;
  tableCode?: string | null;
  customerName?: string | null;
  deliveryAddress?: string | null;
  createdAt: string;
  items: Array<{
    quantity: number;
    name: string;
    unitPriceCents: number;
    modifiers: Array<{ name: string; type: string; priceCents: number }>;
    notes?: string | null;
  }>;
  subtotalCents: number;
  deliveryFeeCents: number;
  discountCents: number;
  totalCents: number;
  payments: Array<{ method: string; amountCents: number; status: string }>;
  notes?: string | null;
}

/**
 * Remove bytes de controle ASCII (0x00–0x1F, 0x7F — incluindo ESC 0x1B e GS 0x1D)
 * para impedir injeção de comandos ESC/POS via campos digitados por clientes.
 */
export function sanitizeEscPosLine(value: string | null | undefined, maxLen = 120): string {
  if (!value) return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Valida que o destino da impressora de rede é um IPv4 privado LAN válido (octetos 0..255)
 * e está na faixa padrão de impressoras térmicas (9100–9109), bloqueando SSRF.
 */
export function validatePrinterTarget(host: string, port: number): void {
  if (!Number.isInteger(port) || port < 9100 || port > 9109) {
    throw new Error('Porta inválida: impressoras térmicas devem usar portas entre 9100 e 9109');
  }

  const trimmed = host.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) {
    throw new Error('Host inválido: informe um IP local da rede interna (ex.: 192.168.0.100)');
  }

  const octets = parts.map((p) => Number(p));
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    throw new Error('Host inválido: octeto IPv4 fora da faixa 0–255');
  }

  const [a, b, c, d] = octets;
  const isPrivateIpv4 =
    (a === 127 && b === 0 && c === 0 && d === 1) ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31);

  if (!isPrivateIpv4) {
    throw new Error('Host inválido: informe um IP local da rede interna (ex.: 192.168.0.100)');
  }
}

function money(cents: number): string {
  return `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
}

export function formatThermalReceiptText(receipt: PrintableReceipt, columns = 42): string {
  const hr = '-'.repeat(columns);
  const lines: string[] = [];

  lines.push(sanitizeEscPosLine(receipt.tenantName, 60).toUpperCase());
  lines.push(
    receipt.type === 'KITCHEN'
      ? `*** COMANDA COZINHA (${sanitizeEscPosLine(receipt.station ?? 'GERAL', 20)}) ***`
      : '*** CUPOM NAO FISCAL ***'
  );
  lines.push(hr);
  lines.push(
    `PEDIDO: #${Math.trunc(receipt.orderNumber)}   CANAL: ${sanitizeEscPosLine(receipt.channel, 20)}`
  );
  if (receipt.tableCode) lines.push(`MESA: ${sanitizeEscPosLine(receipt.tableCode, 20)}`);
  if (receipt.customerName) lines.push(`CLIENTE: ${sanitizeEscPosLine(receipt.customerName, 60)}`);
  if (receipt.deliveryAddress) {
    lines.push(`END: ${sanitizeEscPosLine(receipt.deliveryAddress, 100)}`);
  }
  lines.push(`DATA: ${new Date(receipt.createdAt).toLocaleString('pt-BR')}`);
  lines.push(hr);

  for (const it of receipt.items.slice(0, 100)) {
    const safeName = sanitizeEscPosLine(it.name, 60);
    lines.push(
      `${Math.trunc(it.quantity)}x ${safeName}  ${
        receipt.type === 'CUSTOMER' ? money(it.unitPriceCents * it.quantity) : ''
      }`
    );
    for (const mod of it.modifiers.slice(0, 30)) {
      const prefix = mod.type === 'REMOVAL' ? '  [!] ' : '  + ';
      lines.push(`${prefix}${sanitizeEscPosLine(mod.name, 50)}`);
    }
    if (it.notes) {
      lines.push(`  OBS: ${sanitizeEscPosLine(it.notes, 100)}`);
    }
  }

  if (receipt.type === 'CUSTOMER') {
    lines.push(hr);
    lines.push(`Subtotal: ${money(receipt.subtotalCents)}`);
    if (receipt.deliveryFeeCents > 0) lines.push(`Entrega:  ${money(receipt.deliveryFeeCents)}`);
    if (receipt.discountCents > 0) lines.push(`Desconto: -${money(receipt.discountCents)}`);
    lines.push(`TOTAL:    ${money(receipt.totalCents)}`);
    lines.push(hr);
    lines.push('PAGAMENTOS:');
    for (const p of receipt.payments) {
      lines.push(
        `- ${sanitizeEscPosLine(p.method, 20)}: ${money(p.amountCents)} (${sanitizeEscPosLine(p.status, 20)})`
      );
    }
  }

  if (receipt.notes) {
    lines.push(hr);
    lines.push(`OBS GERAL: ${sanitizeEscPosLine(receipt.notes, 120)}`);
  }

  lines.push(hr);
  lines.push('Obrigado pela preferencia!');
  return lines.join('\n');
}

const MAX_ESCPOS_BYTES = 32 * 1024; // 32 KB — previne Buffer Overflow / sobrecarga na impressora térmica

export function buildEscPosBuffer(text: string): Buffer {
  const init = Buffer.from([0x1b, 0x40]);
  const safeBody = text.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').slice(0, MAX_ESCPOS_BYTES);
  const body = Buffer.from(`${safeBody}\n\n\n\n`, 'utf8').subarray(0, MAX_ESCPOS_BYTES);
  const cut = Buffer.from([0x1d, 0x56, 0x42, 0x00]);
  return Buffer.concat([init, body, cut]);
}

export async function printThermalReceipt(
  receipt: PrintableReceipt,
  config: PrinterConfig,
  systemPrinterFn?: (text: string, deviceName?: string) => Promise<void>
): Promise<{ printed: boolean; mode: string; previewText: string }> {
  const previewText = formatThermalReceiptText(receipt, config.columns);

  if (config.mode === 'SYSTEM_USB') {
    if (systemPrinterFn) {
      await systemPrinterFn(previewText, config.deviceName);
      return {
        printed: true,
        mode: `SYSTEM_USB (${config.deviceName || 'Impressora Padrão'})`,
        previewText,
      };
    }
    return { printed: true, mode: 'VIRTUAL', previewText };
  }

  if (config.mode === 'VIRTUAL' || !config.host) {
    return { printed: true, mode: 'VIRTUAL', previewText };
  }

  const stationKey = receipt.station as
    | 'CHAPA'
    | 'FRITADEIRA'
    | 'BEBIDAS'
    | 'MONTAGEM'
    | undefined;
  const stationTarget =
    receipt.type === 'KITCHEN' && stationKey ? config.stationPrinters?.[stationKey] : undefined;
  const targetHost = stationTarget?.host || config.host;
  const targetPort = stationTarget?.port || config.port;

  validatePrinterTarget(targetHost, targetPort);
  const buffer = buildEscPosBuffer(previewText);

  await new Promise<void>((resolve, reject) => {
    const socket = new net.Socket();
    socket.setTimeout(4000);
    socket.connect(targetPort, targetHost, () => {
      socket.write(buffer, () => {
        socket.end();
        resolve();
      });
    });
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error(`Timeout ao conectar na impressora ${targetHost}:${targetPort}`));
    });
    socket.on('error', (err) => {
      reject(err);
    });
  });

  return { printed: true, mode: `NETWORK_ESCPOS (${targetHost}:${targetPort})`, previewText };
}
