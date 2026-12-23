import crypto from 'node:crypto';
import type { AuthContext } from '../middleware/auth.middleware.js';

interface TicketEntry {
  auth: AuthContext;
  expiresAtMs: number;
}

const TICKET_TTL_MS = 30_000;
const MAX_TICKETS = 5_000;

class SseTicketStore {
  private tickets = new Map<string, TicketEntry>();

  issue(auth: AuthContext, nowMs = Date.now()): string {
    this.sweep(nowMs);
    if (this.tickets.size >= MAX_TICKETS) {
      // Remove o ticket mais antigo para impedir exaustão de memória
      const firstKey = this.tickets.keys().next().value;
      if (firstKey) this.tickets.delete(firstKey);
    }
    const ticket = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(ticket, { auth, expiresAtMs: nowMs + TICKET_TTL_MS });
    return ticket;
  }

  consume(ticket: string, nowMs = Date.now()): AuthContext | null {
    const entry = this.tickets.get(ticket);
    if (!entry) return null;
    // Uso único: remove imediatamente após o consumo
    this.tickets.delete(ticket);
    if (entry.expiresAtMs < nowMs) return null;
    return entry.auth;
  }

  private sweep(nowMs: number) {
    for (const [k, v] of this.tickets.entries()) {
      if (v.expiresAtMs < nowMs) this.tickets.delete(k);
    }
  }
}

export const sseTicketStore = new SseTicketStore();
