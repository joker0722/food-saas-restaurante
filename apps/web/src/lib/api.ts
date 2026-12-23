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

export function clearStoredAuth() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('food_saas_token');
  localStorage.removeItem('food_saas_user');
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
  options: RequestInit & { auth?: boolean } = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }


  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ message: `Erro HTTP ${res.status}` }));
    if(path==='/api/v1/auth/login'&&errBody.message==='Informe o código do autenticador'){
      const otp=window.prompt('Código de 6 dígitos do autenticador');
      if(otp)return apiFetch<T>(path,{...options,body:JSON.stringify({...JSON.parse(String(options.body)),otp})});
    }
    throw new Error(errBody.message ?? `Erro HTTP ${res.status}`);
  }

  return res.json() as Promise<T>;
}
