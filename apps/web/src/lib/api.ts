const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL ?? '';
const isLocalhostUrl = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(configuredApiUrl);

/**
 * No navegador, quando NEXT_PUBLIC_API_URL aponta para localhost (ou está vazio),
 * usa caminho relativo same-origin ('') que passa pelo proxy do Next.js (/api/v1/* -> API).
 * Assim funciona perfeitamente no celular via Wi-Fi (192.168.x.x) ou túnel HTTPS!
 */
export const API_URL =
  typeof window !== 'undefined'
    ? isLocalhostUrl
      ? ''
      : configuredApiUrl
    : (process.env.INTERNAL_API_URL ?? (configuredApiUrl || 'http://127.0.0.1:3333'));

export function setStoredAuth(_token:string,_user:unknown) { clearStoredAuth() }

const getCache = new Map<string, { data: unknown; expiresAt: number }>();
const inflightGets = new Map<string, Promise<unknown>>();

export function getCachedApi<T>(path: string): T | undefined {
  const hit = getCache.get(path);
  return hit ? (hit.data as T) : undefined;
}

export function invalidateApiCache(prefix?: string) {
  if (!prefix) {
    getCache.clear();
    return;
  }
  for (const key of getCache.keys()) {
    if (key.startsWith(prefix)) getCache.delete(key);
  }
}

export function clearStoredAuth() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('food_saas_token');
  localStorage.removeItem('food_saas_user');
  getCache.clear();
  window.dispatchEvent(new Event('staff-change'));
}

export async function logoutSession() {
  try {
    await fetch(`${API_URL}/api/v1/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
  } catch {
    // ignora erro de rede ao sair
  }
  clearStoredAuth();
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { auth?: boolean; ttlMs?: number; skipCache?: boolean } = {}
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const isGet = method === 'GET' && !options.body;
  const ttlMs = options.ttlMs ?? (isGet ? 4000 : 0);

  if (isGet && !options.skipCache && ttlMs > 0) {
    const cached = getCache.get(path);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as T;
    }
    const pending = inflightGets.get(path);
    if (pending) return pending as Promise<T>;
  }

  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const run = async (): Promise<T> => {
    const res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
      credentials: 'include',
      cache: 'no-store',
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ message: `Erro HTTP ${res.status}` }));
      if (path === '/api/v1/auth/login' && errBody.message === 'Informe o código do autenticador') {
        const otp = window.prompt('Código de 6 dígitos do autenticador');
        if (otp)
          return apiFetch<T>(path, {
            ...options,
            body: JSON.stringify({ ...JSON.parse(String(options.body)), otp }),
          });
      }
      throw new Error(errBody.message ?? `Erro HTTP ${res.status}`);
    }

    const data = (await res.json()) as T;
    if (isGet && ttlMs > 0) {
      getCache.set(path, { data, expiresAt: Date.now() + ttlMs });
    } else if (!isGet) {
      getCache.clear();
    }
    return data;
  };

  if (isGet) {
    const promise = run().finally(() => inflightGets.delete(path));
    inflightGets.set(path, promise);
    return promise;
  }

  return run();
}
