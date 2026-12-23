import { describe, it, expect } from 'vitest';
import { isOriginAllowed, getAllowedCorsHeader } from '../app.js';
import { escapeCsvCell } from '../common/security/csv.js';
import { sseTicketStore } from '../common/security/sse-ticket.service.js';
import { MercadoPagoPixProvider } from '../modules/payments/pix.provider.js';
import { validateMercadoPagoSettlement } from '../modules/payments/payments.routes.js';
import {
  serializeOrderForRole,
  serializePublicOrder,
  validateCounterPaymentsSum,
  validateRoleStatusTransition,
} from '../modules/orders/order.service.js';
import {
  buildEscPosBuffer,
  sanitizeEscPosLine,
  validatePrinterTarget,
} from '../../../desktop/electron/printer.js';
import {
  assertStaffRoleMutationAllowed,
  isReservedTenantSlug,
  isSafePublicImageUrl,
  validateCookieCsrfOrigin,
} from '../common/security/guards.js';
import {
  assertSafePayload,
  LoginBruteForceGuard,
} from '../common/security/defense.service.js';
import { signAccessToken, verifyAccessToken } from '../common/middleware/auth.middleware.js';
import { signCustomerToken } from '../modules/customers/customers.routes.js';

describe('Suíte de Regressão de Segurança — Hardening Completo', () => {
  describe('CRIT-01: Webhook Mercado Pago (fail-closed & conferência de valor)', () => {
    it('rejeita assinatura webhook quando MERCADOPAGO_WEBHOOK_SECRET não está configurado', () => {
      const provider = new MercadoPagoPixProvider();
      expect(provider.verifyWebhookSignature({}, '12345')).toBe(false);
    });

    it('rejeita divergência de valor ou referência do pedido na liquidação', () => {
      expect(() =>
        validateMercadoPagoSettlement({
          mpStatus: 'approved',
          mpAmount: 1.0, // tentou pagar R$ 1,00 por um pedido de R$ 44,90
          mpExternalReference: 'ord_1',
          expectedAmountCents: 4490,
          expectedOrderId: 'ord_1',
        })
      ).toThrow(/Divergência de valor/);

      expect(() =>
        validateMercadoPagoSettlement({
          mpStatus: 'approved',
          mpAmount: 44.9,
          mpExternalReference: 'ord_OUTRO',
          expectedAmountCents: 4490,
          expectedOrderId: 'ord_1',
        })
      ).toThrow(/Divergência de referência/);

      expect(
        validateMercadoPagoSettlement({
          mpStatus: 'pending',
          mpAmount: 44.9,
          mpExternalReference: 'ord_1',
          expectedAmountCents: 4490,
          expectedOrderId: 'ord_1',
        })
      ).toBe('IGNORE');

      expect(
        validateMercadoPagoSettlement({
          mpStatus: 'approved',
          mpAmount: 44.9,
          mpExternalReference: 'ord_1',
          expectedAmountCents: 4490,
          expectedOrderId: 'ord_1',
        })
      ).toBe('APPROVED');
    });
  });

  describe('CRIT-02: Antifraude no PDV e RBAC de transições', () => {
    it('bloqueia registro de venda paga no balcão com soma de pagamentos menor que totalCents', () => {
      expect(() =>
        validateCounterPaymentsSum({
          isPaidAtCounter: true,
          totalCents: 10000,
          payments: [{ amountCents: 1 }],
        })
      ).toThrow(/menor que o total/);

      expect(() =>
        validateCounterPaymentsSum({
          isPaidAtCounter: true,
          totalCents: 10000,
          payments: [{ amountCents: 6000 }, { amountCents: 4000 }],
        })
      ).not.toThrow();
    });

    it('impede KITCHEN de cancelar ou concluir e impede COURIER de cancelar', () => {
      expect(() => validateRoleStatusTransition('KITCHEN', 'CANCELED')).toThrow();
      expect(() => validateRoleStatusTransition('KITCHEN', 'COMPLETED')).toThrow();
      expect(() => validateRoleStatusTransition('KITCHEN', 'READY')).not.toThrow();

      expect(() => validateRoleStatusTransition('COURIER', 'CANCELED')).toThrow();
      expect(() => validateRoleStatusTransition('COURIER', 'COMPLETED')).not.toThrow();
    });
  });

  describe('CRIT-04: CORS estrito', () => {
    it('bloqueia origens externas não autorizadas e aceita apenas origens da allowlist', () => {
      expect(isOriginAllowed('https://site-malicioso.evil')).toBe(false);
      expect(getAllowedCorsHeader('https://site-malicioso.evil')).toBeUndefined();

      expect(isOriginAllowed('http://localhost:3000')).toBe(true);
      expect(getAllowedCorsHeader('http://localhost:3000')).toBe('http://localhost:3000');
    });
  });

  describe('HIGH-02 & MED-03: Mascaramento de PII no tracking público e menor privilégio', () => {
    const sampleOrder = {
      id: 'ord_1',
      tenantId: 'tenant_secret_id',
      tableId: null,
      courierId: 'cour_1',
      cashRegisterId: null,
      number: 105,
      trackingToken: 'tok_abc',
      channel: 'DELIVERY' as const,
      status: 'IN_KITCHEN' as const,
      customerName: 'Maria Silva Souza',
      customerPhone: '11999998888',
      customerLat:-23.4, customerLng:-46.7, courierLat:-23.5, courierLng:-46.6,
      deliveryAddress: 'Rua Secreta 420, Apto 12',
      deliveryNeighborhood: 'Centro',
      subtotalCents: 3890,
      deliveryFeeCents: 600,
      discountCents: 0,
      totalCents: 4490,
      changeForCents: null,
      notes: null,
      cancelReason: null,
      stockDeducted: true,
      paidAt: new Date(),
      kitchenStartedAt: new Date(),
      readyAt: null,
      dispatchedAt: null,
      completedAt: null,
      canceledAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      table: null,
      courier: { id: 'cour_1', name: 'Rafael Motoboy' },
      items: [],
      payments: [
        {
          id: 'pay_1',
          tenantId: 'tenant_secret_id',
          orderId: 'ord_1',
          provider: 'SIMULATOR',
          externalId: 'ext_1',
          method: 'PIX',
          amountCents: 4490,
          status: 'APPROVED' as const,
          pixQrCode: null,
          pixCopyPaste: null,
          expiresAt: null,
          paidAt: new Date(),
          idempotencyKey: 'idem_1',
          createdAt: new Date(),
        },
      ],
    };

    it('mascara telefone, endereço completo, sobrenome e tenantId no tracking público', () => {
      const pub = serializePublicOrder(sampleOrder);
      expect(pub.customerName).toBe('Maria');
      expect(pub.customerPhone).toBeNull();
      expect(pub.deliveryAddress).toBe('Bairro Centro');
      expect(pub.tenantId).toBe('');
      expect(pub.customerLat).toBeNull();
      expect(pub.customerLng).toBeNull();
    });

    it('oculta pagamentos e dados pessoais do cliente para o papel KITCHEN', () => {
      const kitchenView = serializeOrderForRole(sampleOrder, 'KITCHEN');
      expect(kitchenView.customerName).toBe('Maria');
      expect(kitchenView.customerPhone).toBeNull();
      expect(kitchenView.deliveryAddress).toBeNull();
      expect(kitchenView.payments).toEqual([]);
      expect(kitchenView.trackingToken).toBe('');
      expect(kitchenView.courierLat).toBeNull();
      expect(kitchenView.customerLat).toBeNull();
    });
  });

  describe('HIGH-04: Ticket SSE efêmero de uso único (sem JWT na URL)', () => {
    it('consome o ticket exatamente uma vez e rejeita reutilização ou expiração', () => {
      const auth = {
        userId: 'u1',
        tenantId: 't1',
        tenantSlug: 'smash-house',
        role: 'KITCHEN' as const,
        name: 'João',
        email: 'cozinha@smashhouse.com',
      };

      const t0 = 1_000_000;
      const ticket = sseTicketStore.issue(auth, t0);
      expect(sseTicketStore.consume(ticket, t0 + 5_000)).toEqual(auth);
      // Reuso bloqueado
      expect(sseTicketStore.consume(ticket, t0 + 6_000)).toBeNull();

      // Expiração após 30s
      const expired = sseTicketStore.issue(auth, t0);
      expect(sseTicketStore.consume(expired, t0 + 35_000)).toBeNull();
    });
  });

  describe('HIGH-05: Proteção contra CSV Formula Injection', () => {
    it('neutraliza fórmulas iniciadas por =, +, -, @ e escapa aspas', () => {
      expect(escapeCsvCell('=CMD|" /C calc"!A0')).toBe('"\'=CMD|"" /C calc""!A0"');
      expect(escapeCsvCell('+SUM(A1:A2)')).toBe('"\'+SUM(A1:A2)"');
      expect(escapeCsvCell('-2+3')).toBe('"\'-2+3"');
      expect(escapeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
      expect(escapeCsvCell('Carlos Dono')).toBe('"Carlos Dono"');
    });
  });

  describe('MED-02: Sanitização ESC/POS e anti-SSRF na impressora térmica Electron', () => {
    it('remove bytes de controle ESC/GS/NUL de campos digitados por clientes', () => {
      const malicious = 'João\x1b@\x1dV\x00\nDROP TABLE';
      const clean = sanitizeEscPosLine(malicious);
      expect(clean).not.toContain('\x1b');
      expect(clean).not.toContain('\x1d');
      expect(clean).not.toContain('\x00');
      expect(clean).toBe('João @ V DROP TABLE');
    });

    it('bloqueia IPs externos/metadata SSRF e portas fora da faixa térmica 9100–9109', () => {
      expect(() => validatePrinterTarget('169.254.169.254', 9100)).toThrow(/Host inválido/);
      expect(() => validatePrinterTarget('8.8.8.8', 9100)).toThrow(/Host inválido/);
      expect(() => validatePrinterTarget('192.168.0.100', 22)).toThrow(/Porta inválida/);
      expect(() => validatePrinterTarget('192.168.0.100', 5432)).toThrow(/Porta inválida/);
      expect(() => validatePrinterTarget('192.168.0.100', 9100)).not.toThrow();
      expect(() => validatePrinterTarget('10.0.0.50', 9101)).not.toThrow();
    });
  });

  describe('EXTREME-01: Proteção CSRF para Cookies HttpOnly', () => {
    it('bloqueia mutações autenticadas por cookie vindas de origem externa ou sem origin/referer', () => {
      expect(
        validateCookieCsrfOrigin({
          method: 'POST',
          hasAuthCookie: true,
          hasBearerHeader: false,
          origin: 'https://atacante.evil',
        })
      ).toBe(false);

      expect(
        validateCookieCsrfOrigin({
          method: 'DELETE',
          hasAuthCookie: true,
          hasBearerHeader: false,
        })
      ).toBe(false);

      expect(
        validateCookieCsrfOrigin({
          method: 'POST',
          hasAuthCookie: true,
          hasBearerHeader: false,
          origin: 'http://localhost:3000',
        })
      ).toBe(true);

      // GET não é mutação; Bearer não depende de cookie
      expect(
        validateCookieCsrfOrigin({
          method: 'GET',
          hasAuthCookie: true,
          hasBearerHeader: false,
          origin: 'https://atacante.evil',
        })
      ).toBe(true);
    });
  });

  describe('EXTREME-02: Bloqueio de Escalação de Privilégio (MANAGER -> OWNER)', () => {
    it('impede MANAGER de promover a OWNER, editar OWNER ou alterar próprio papel', () => {
      expect(() =>
        assertStaffRoleMutationAllowed({
          actorUserId: 'mgr_1',
          actorRole: 'MANAGER',
          targetUserId: 'cash_1',
          targetCurrentRole: 'CASHIER',
          requestedRole: 'OWNER',
        })
      ).toThrow(/promover/);

      expect(() =>
        assertStaffRoleMutationAllowed({
          actorUserId: 'mgr_1',
          actorRole: 'MANAGER',
          targetUserId: 'own_1',
          targetCurrentRole: 'OWNER',
          requestedIsActive: false,
        })
      ).toThrow(/Dono/);

      expect(() =>
        assertStaffRoleMutationAllowed({
          actorUserId: 'mgr_1',
          actorRole: 'MANAGER',
          targetUserId: 'mgr_1',
          targetCurrentRole: 'MANAGER',
          requestedRole: 'OWNER',
        })
      ).toThrow(/próprio nível/);

      expect(() =>
        assertStaffRoleMutationAllowed({
          actorUserId: 'own_1',
          actorRole: 'OWNER',
          targetUserId: 'cash_1',
          targetCurrentRole: 'CASHIER',
          requestedRole: 'MANAGER',
          requestedIsActive: true,
        })
      ).not.toThrow();
    });
  });

  describe('EXTREME-03: Slugs Reservados & Validação HTTPS Anti-SSRF/XSS de Imagens', () => {
    it('bloqueia slugs reservados do roteamento e URLs de imagem perigosas', () => {
      expect(isReservedTenantSlug('admin')).toBe(true);
      expect(isReservedTenantSlug('master')).toBe(true);
      expect(isReservedTenantSlug('hub')).toBe(true);
      expect(isReservedTenantSlug('criar-loja')).toBe(true);
      expect(isReservedTenantSlug('brasa-smash')).toBe(false);

      expect(isSafePublicImageUrl('javascript:alert(1)')).toBe(false);
      expect(isSafePublicImageUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
      expect(isSafePublicImageUrl('https://192.168.0.10/foto.png')).toBe(false);
      expect(isSafePublicImageUrl('https://localhost/foto.png')).toBe(false);
      expect(isSafePublicImageUrl('https://confiavel.com@atacante.evil/foto.png')).toBe(false);
      expect(isSafePublicImageUrl('https://[::1]/foto.png')).toBe(false);
      expect(isSafePublicImageUrl('https://[fe80::1]/foto.png')).toBe(false);
      expect(isSafePublicImageUrl('https://2130706433/foto.png')).toBe(false);
      expect(isSafePublicImageUrl('https://cdn.smashhouse.com/burger.webp')).toBe(true);
    });
  });

  describe('DEFENSE-01: Separação Criptográfica de Tokens (Cliente vs Staff — Anti-Escalação)', () => {
    it('rejeita token JWT de cliente ao tentar acessar rotas administrativas de staff', () => {
      const custToken = signCustomerToken({
        type: 'CUSTOMER',
        walletId: 'wallet_1',
        tenantId: 'tenant_1',
        phone: '11999990001',
      });

      expect(() => verifyAccessToken(custToken)).toThrow(/inválido ou expirado/i);

      const staffToken = signAccessToken({
        userId: 'user_1',
        tenantId: 'tenant_1',
        tenantSlug: 'smash-house',
        role: 'OWNER',
        name: 'Carlos',
        email: 'dono@smashhouse.com',
      });
      const verified = verifyAccessToken(staffToken);
      expect(verified.userId).toBe('user_1');
      expect(verified.role).toBe('OWNER');
    });
  });

  describe('DEFENSE-02: CSRF Estrito (Bloqueio de Origin: null e Sec-Fetch-Site: cross-site)', () => {
    it('rejeita requisições com Origin: null (iframe sandbox) ou Sec-Fetch-Site: cross-site', () => {
      expect(
        validateCookieCsrfOrigin({
          method: 'POST',
          hasAuthCookie: true,
          hasBearerHeader: false,
          origin: 'null',
        })
      ).toBe(false);

      expect(
        validateCookieCsrfOrigin({
          method: 'PATCH',
          hasAuthCookie: true,
          hasBearerHeader: false,
          origin: 'http://localhost:3000',
          secFetchSite: 'cross-site',
        })
      ).toBe(false);
    });
  });

  describe('DEFENSE-03: Prototype Pollution, Null Byte & JSON Bomb / Buffer Exhaustion', () => {
    it('bloqueia chaves __proto__/constructor/prototype, null bytes, profundidade excessiva e arrays gigantes', () => {
      const protoPayload = JSON.parse('{"__proto__":{"isAdmin":true}}');
      expect(() => assertSafePayload(protoPayload)).toThrow(/Chave proibida/);
      expect(() => assertSafePayload({ constructor: { prototype: {} } })).toThrow(/Chave proibida/);
      expect(() => assertSafePayload({ name: 'Burger\u0000evil' })).toThrow(/nulo/);

      // Profundidade excessiva (> 12)
      let deep: Record<string, unknown> = { ok: true };
      for (let i = 0; i < 15; i++) deep = { nested: deep };
      expect(() => assertSafePayload(deep)).toThrow(/profundidade/);

      // Array gigante (> 200)
      expect(() => assertSafePayload({ items: new Array(201).fill(1) })).toThrow(/quantidade máxima/);

      // Payload legítimo passa sem erro
      expect(() =>
        assertSafePayload({
          customerName: 'Ana',
          items: [{ productId: 'p1', quantity: 2 }],
        })
      ).not.toThrow();
    });
  });

  describe('DEFENSE-04: Bloqueio Progressivo contra Brute-Force / Credential Stuffing / APT', () => {
    it('bloqueia após 5 falhas consecutivas e libera após login bem-sucedido', () => {
      const guard = new LoginBruteForceGuard({ maxFailures: 5, lockDurationMs: 60_000 });
      const t0 = 10_000;
      for (let i = 1; i <= 4; i++) {
        const res = guard.recordFailure('staff', 'dono@smashhouse.com', t0 + i * 1000);
        expect(res.lockedNow).toBe(false);
      }
      const fifth = guard.recordFailure('staff', 'dono@smashhouse.com', t0 + 5000);
      expect(fifth.lockedNow).toBe(true);

      const state = guard.isLocked('staff', 'dono@smashhouse.com', t0 + 10_000);
      expect(state.locked).toBe(true);
      expect(state.retryAfterSeconds).toBeGreaterThan(0);

      guard.recordSuccess('staff', 'dono@smashhouse.com');
      expect(guard.isLocked('staff', 'dono@smashhouse.com', t0 + 11_000).locked).toBe(false);
    });
  });

  describe('DEFENSE-05: Buffer Overflow & Validação Estrita de IPv4 na Impressora Térmica', () => {
    it('rejeita octetos IPv4 > 255 e limita buffer ESC/POS a 32 KB', () => {
      expect(() => validatePrinterTarget('192.168.999.1', 9100)).toThrow(/octeto/i);
      const huge = 'A'.repeat(100_000);
      const buf = buildEscPosBuffer(huge);
      expect(buf.byteLength).toBeLessThanOrEqual(32 * 1024 + 16);
    });
  });
});
