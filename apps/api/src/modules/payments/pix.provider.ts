import crypto from 'node:crypto';
import { env } from '../../config/env.js';

export interface CreatePixChargeInput {
  orderId: string;
  orderNumber: number;
  amountCents: number;
  description: string;
  payerEmail?: string;
  payerName?: string;
  idempotencyKey: string;
  expiresAt: Date;
}

export interface CreatePixChargeResult {
  provider: 'MERCADOPAGO' | 'SIMULATOR';
  externalId: string;
  pixQrCode: string; // base64 ou SVG data URL para exibição direta
  pixCopyPaste: string;
  expiresAt: Date;
}

export interface PixProvider {
  readonly name: 'MERCADOPAGO' | 'SIMULATOR';
  createPixCharge(input: CreatePixChargeInput): Promise<CreatePixChargeResult>;
  verifyWebhookSignature(headers: Record<string, string | string[] | undefined>, dataId: string): boolean;
}

function generateMockQrSvgDataUrl(payload: string): string {
  // Gera um padrão determinístico visual de QR Code em SVG para dev/sandbox sem dependência externa
  const hash = crypto.createHash('sha256').update(payload).digest();
  const size = 21;
  const cells: string[] = [];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const isCorner =
        (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);
      let fill = false;
      if (isCorner) {
        const lx = x >= size - 7 ? x - (size - 7) : x;
        const ly = y >= size - 7 ? y - (size - 7) : y;
        const onOuter = lx === 0 || lx === 6 || ly === 0 || ly === 6;
        const onInner = lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4;
        fill = onOuter || onInner;
      } else {
        const idx = (y * size + x) % hash.length;
        fill = ((hash[idx] >> ((x + y) % 8)) & 1) === 1;
      }
      if (fill) {
        cells.push(`<rect x="${x + 2}" y="${y + 2}" width="1" height="1" fill="#111827"/>`);
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 4} ${size + 4}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#ffffff"/>${cells.join('')}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

export class SimulatorPixProvider implements PixProvider {
  readonly name = 'SIMULATOR' as const;

  async createPixCharge(input: CreatePixChargeInput): Promise<CreatePixChargeResult> {
    const externalId = `sim_pix_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const amountReais = (input.amountCents / 100).toFixed(2);
    const pixCopyPaste = [
      '00020126580014BR.GOV.BCB.PIX0136simulador-food-saas-pix-local-dev',
      `520400005303986540${amountReais.length}${amountReais}`,
      `5802BR5915FOODSAAS SIMUL6009SAO PAULO62140510PEDIDO${input.orderNumber}6304ABCD`,
    ].join('');

    return {
      provider: 'SIMULATOR',
      externalId,
      pixQrCode: generateMockQrSvgDataUrl(`${externalId}:${pixCopyPaste}`),
      pixCopyPaste,
      expiresAt: input.expiresAt,
    };
  }

  verifyWebhookSignature(): boolean {
    return true;
  }
}

export class MercadoPagoPixProvider implements PixProvider {
  readonly name = 'MERCADOPAGO' as const;

  async createPixCharge(input: CreatePixChargeInput): Promise<CreatePixChargeResult> {
    if (!env.MERCADOPAGO_ACCESS_TOKEN) {
      throw new Error('MERCADOPAGO_ACCESS_TOKEN não configurado');
    }

    const response = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.MERCADOPAGO_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': input.idempotencyKey,
      },
      body: JSON.stringify({
        transaction_amount: Number((input.amountCents / 100).toFixed(2)),
        description: input.description,
        payment_method_id: 'pix',
        date_of_expiration: input.expiresAt.toISOString(),
        notification_url: `${env.PUBLIC_API_URL}/api/v1/webhooks/mercadopago`,
        external_reference: input.orderId,
        payer: {
          email: input.payerEmail ?? 'cliente@pedido.local',
          first_name: input.payerName ?? 'Cliente',
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Erro Mercado Pago (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as {
      id: number | string;
      point_of_interaction?: {
        transaction_data?: {
          qr_code?: string;
          qr_code_base64?: string;
        };
      };
    };

    const txData = data.point_of_interaction?.transaction_data;
    const qrBase64 = txData?.qr_code_base64
      ? `data:image/png;base64,${txData.qr_code_base64}`
      : generateMockQrSvgDataUrl(String(data.id));

    return {
      provider: 'MERCADOPAGO',
      externalId: String(data.id),
      pixQrCode: qrBase64,
      pixCopyPaste: txData?.qr_code ?? '',
      expiresAt: input.expiresAt,
    };
  }

  verifyWebhookSignature(
    headers: Record<string, string | string[] | undefined>,
    dataId: string
  ): boolean {
    // Fail-closed: nunca aceita webhook Mercado Pago sem secret configurado
    if (!env.MERCADOPAGO_WEBHOOK_SECRET) {
      return false;
    }

    const xSignature = String(headers['x-signature'] ?? '');
    const xRequestId = String(headers['x-request-id'] ?? '');
    if (!xSignature) return false;

    const parts = Object.fromEntries(
      xSignature.split(',').map((kv) => {
        const [k, v] = kv.trim().split('=');
        return [k, v];
      })
    );

    if (!parts.ts || !parts.v1) return false;

    const manifest = `id:${dataId};request-id:${xRequestId};ts:${parts.ts};`;
    const expected = crypto
      .createHmac('sha256', env.MERCADOPAGO_WEBHOOK_SECRET)
      .update(manifest)
      .digest('hex');

    try {
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
    } catch {
      return false;
    }
  }
}

export function getPixProvider(): PixProvider {
  if (env.PIX_PROVIDER === 'MERCADOPAGO' && env.MERCADOPAGO_ACCESS_TOKEN) {
    return new MercadoPagoPixProvider();
  }
  return new SimulatorPixProvider();
}
