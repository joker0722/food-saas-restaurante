import { getStoredUser,apiRequest } from './api';

const queueKey=()=> 'food_saas_pdv_offline_queue:'+getStoredUser()?.tenantId;

export interface OfflineOrderJob {
  id: string;
  queuedAt: string;
  payload: Record<string, unknown>;
  totalCents: number;
}

export function getOfflineQueue(): OfflineOrderJob[] {
  try {
    const raw = localStorage.getItem(queueKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineOrderJob[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(jobs: OfflineOrderJob[]) {
  localStorage.setItem(queueKey(), JSON.stringify(jobs));
}

export function enqueueOfflineOrder(
  payload: Record<string, unknown>,
  totalCents: number
): OfflineOrderJob {
  const job: OfflineOrderJob = {
    id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    queuedAt: new Date().toISOString(),
    payload,
    totalCents,
  };
  const current = getOfflineQueue();
  current.push(job);
  saveOfflineQueue(current);
  return job;
}

export async function syncOfflineQueue(): Promise<{ synced: number; remaining: number }> {
  const scope=queueKey();
    const jobs = getOfflineQueue();
  if (jobs.length === 0) return { synced: 0, remaining: 0 };

  const failed: OfflineOrderJob[] = [];
  let synced = 0;

  for (const job of jobs) {
    if(scope!==queueKey())break;
    try {
      await apiRequest('/api/v1/orders', {
        method: 'POST',
        body: JSON.stringify(job.payload),
      });
      synced++;
    } catch {
      failed.push(job);
    }
  }

  if(scope===queueKey())saveOfflineQueue([...failed,...getOfflineQueue().filter(j=>!jobs.some(x=>x.id===j.id))]);
  return { synced, remaining: failed.length };
}
