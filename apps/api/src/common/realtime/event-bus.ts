import type { ServerResponse } from 'node:http';
import type { RealtimeEventPayload } from '@food-saas/shared';

interface SseClient {
  id: string;
  res: ServerResponse;
}

class RealtimeEventBus {
  private tenantClients = new Map<string, Set<SseClient>>();
  private trackingClients = new Map<string, Set<SseClient>>();

  subscribeTenant(tenantId: string, client: SseClient): () => void {
    let set = this.tenantClients.get(tenantId);
    if (!set) {
      set = new Set();
      this.tenantClients.set(tenantId, set);
    }
    set.add(client);
    return () => {
      set?.delete(client);
      if (set?.size === 0) this.tenantClients.delete(tenantId);
    };
  }

  subscribeTracking(trackingToken: string, client: SseClient): () => void {
    let set = this.trackingClients.get(trackingToken);
    if (!set) {
      set = new Set();
      this.trackingClients.set(trackingToken, set);
    }
    set.add(client);
    return () => {
      set?.delete(client);
      if (set?.size === 0) this.trackingClients.delete(trackingToken);
    };
  }

  publish(event: Omit<RealtimeEventPayload, 'timestamp'>): void {
    const payload: RealtimeEventPayload = {
      ...event,
      timestamp: new Date().toISOString(),
    };
    if(payload.orderId&&payload.type.startsWith('order.')){
      const id=payload.orderId;
      void import('../../modules/alerts/alerts.js').then(m=>m.notify(id)).catch(()=>console.warn('Falha na notificação'));
    }
    const serialized = `event: ${payload.type}\ndata: ${JSON.stringify(payload)}\n\n`;

    const staffEvent = {
      type:payload.type, timestamp:payload.timestamp, orderId:payload.orderId,
      data:payload.type==='courier.location'?{}:payload.data
    };
    const staffMessage='event: '+payload.type+'\ndata: '+JSON.stringify(staffEvent)+'\n\n';
    if (payload.tenantId) {
      const clients = this.tenantClients.get(payload.tenantId);
      if (clients) {
        for (const c of clients) {
          try {
            c.res.write(staffMessage);
          } catch {
            clients.delete(c);
          }
        }
      }
    }

    if (payload.trackingToken) {
      const clients = this.trackingClients.get(payload.trackingToken);
      if (clients) {
        for (const c of clients) {
          try {
            c.res.write(serialized);
          } catch {
            clients.delete(c);
          }
        }
      }
    }
  }
}

export const realtimeBus = new RealtimeEventBus();
