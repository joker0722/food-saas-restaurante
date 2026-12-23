import crypto from 'node:crypto';
import { Errors } from '../errors/app-error.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface PayloadGuardOptions {
  maxDepth?: number;
  maxArrayLength?: number;
  maxTotalKeys?: number;
  maxStringLength?: number;
}

/**
 * Deriva chaves criptográficas separadas por domínio (ex.: 'staff' vs 'customer')
 * usando HMAC-SHA256 sobre JWT_SECRET, eliminando confusão de tokens entre papéis.
 */
export function deriveJwtKey(
  masterSecret: string,
  domain: 'staff' | 'customer' | 'master'
): string {
  return crypto
    .createHmac('sha256', masterSecret)
    .update(`food-saas:jwt-key:v1:${domain}`)
    .digest('hex');
}

/**
 * Varredura defensiva de payloads JSON antes da validação Zod:
 * - Bloqueia Prototype Pollution (__proto__, constructor, prototype)
 * - Bloqueia Null Byte smuggling (\u0000)
 * - Bloqueia JSON Bomb / Stack & Buffer Exhaustion (profundidade, arrays e strings gigantes)
 */
export function assertSafePayload(
  value: unknown,
  opts: PayloadGuardOptions = {}
): void {
  const maxDepth = opts.maxDepth ?? 12;
  const maxArrayLength = opts.maxArrayLength ?? 200;
  const maxTotalKeys = opts.maxTotalKeys ?? 600;
  const maxStringLength = opts.maxStringLength ?? 32_768;

  let keyCount = 0;

  function walk(node: unknown, depth: number): void {
    if (depth > maxDepth) {
      throw Errors.badRequest('Payload excede a profundidade máxima permitida');
    }
    if (node === null || node === undefined) return;

    if (typeof node === 'string') {
      if (node.length > maxStringLength) {
        throw Errors.badRequest('Campo de texto excede o tamanho máximo permitido');
      }
      if (node.includes('\u0000')) {
        throw Errors.badRequest('Caractere nulo inválido detectado no payload');
      }
      return;
    }

    if (typeof node !== 'object') return;

    if (Array.isArray(node)) {
      if (node.length > maxArrayLength) {
        throw Errors.badRequest('Lista excede a quantidade máxima de itens permitida');
      }
      for (let i = 0; i < node.length; i++) {
        walk(node[i], depth + 1);
      }
      return;
    }

    const keys = Object.keys(node as Record<string, unknown>);
    keyCount += keys.length;
    if (keyCount > maxTotalKeys) {
      throw Errors.badRequest('Payload excede o limite de propriedades permitidas');
    }

    for (const key of keys) {
      if (key.length > 256 || key.includes('\u0000')) throw Errors.badRequest('Campo inválido');
      if (FORBIDDEN_KEYS.has(key)) {
        throw Errors.badRequest(`Chave proibida detectada no payload: ${key}`);
      }
      walk((node as Record<string, unknown>)[key], depth + 1);
    }
  }

  walk(value, 0);
}

interface AttemptEntry {
  failures: number;
  firstFailureAt: number;
  lockedUntil: number;
}

/**
 * Proteção contra Força Bruta, Credential Stuffing e APT Login Spraying
 * com bloqueio progressivo e limite de memória (anti-DoS).
 */
export class LoginBruteForceGuard {
  private readonly entries = new Map<string, AttemptEntry>();
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly lockDurationMs: number;
  private readonly maxMapEntries: number;

  constructor(params?: {
    maxFailures?: number;
    windowMs?: number;
    lockDurationMs?: number;
    maxMapEntries?: number;
  }) {
    this.maxFailures = params?.maxFailures ?? 5;
    this.windowMs = params?.windowMs ?? 15 * 60 * 1000;
    this.lockDurationMs = params?.lockDurationMs ?? 15 * 60 * 1000;
    this.maxMapEntries = params?.maxMapEntries ?? 10_000;
  }

  private normalizeKey(scope: string, identifier: string): string {
    return `${scope}:${identifier.trim().toLowerCase()}`;
  }

  isLocked(scope: string, identifier: string, now = Date.now()): {
    locked: boolean;
    retryAfterSeconds: number;
  } {
    const key = this.normalizeKey(scope, identifier);
    const entry = this.entries.get(key);
    if (!entry) return { locked: false, retryAfterSeconds: 0 };

    if (entry.lockedUntil > now) {
      return {
        locked: true,
        retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000),
      };
    }

    if (now - entry.firstFailureAt > this.windowMs) {
      this.entries.delete(key);
    }
    return { locked: false, retryAfterSeconds: 0 };
  }

  recordFailure(scope: string, identifier: string, now = Date.now()): {
    lockedNow: boolean;
    failures: number;
  } {
    const key = this.normalizeKey(scope, identifier);
    const existing = this.entries.get(key);

    if (!existing || now - existing.firstFailureAt > this.windowMs) {
      if (this.entries.size >= this.maxMapEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey) this.entries.delete(oldestKey);
      }
      this.entries.set(key, {
        failures: 1,
        firstFailureAt: now,
        lockedUntil: 0,
      });
      return { lockedNow: false, failures: 1 };
    }

    existing.failures += 1;
    let lockedNow = false;
    if (existing.failures >= this.maxFailures) {
      existing.lockedUntil = now + this.lockDurationMs;
      lockedNow = true;
    }
    this.entries.set(key, existing);
    return { lockedNow, failures: existing.failures };
  }

  recordSuccess(scope: string, identifier: string): void {
    this.entries.delete(this.normalizeKey(scope, identifier));
  }
}

export const loginBruteForceGuard = new LoginBruteForceGuard();
