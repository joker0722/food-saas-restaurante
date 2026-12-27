'use client';
import { staffHome, type Staff } from '@/lib/access';


import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock } from 'lucide-react';
import { MesaFlowLogo } from '@/components/MesaFlowLogo';
import { apiFetch, setStoredAuth } from '@/lib/api';
import { triggerCookieConsentIfNeeded } from '@/components/CookieConsentBanner';

const IS_DEV = process.env.NODE_ENV !== 'production';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        accessToken: string;
        user: Staff;
      }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setStoredAuth(res.accessToken, res.user);
      triggerCookieConsentIfNeeded();
      router.replace(staffHome(res.user));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha no login');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 text-zinc-100">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-8">
        <div className="mb-6 flex items-center justify-between gap-3">
          <MesaFlowLogo size={42} showText subtitle="by WOW Systems" />
          <span className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
            Acesso da Equipe
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-400">E-mail</label>
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="seu@restaurante.com"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-400">Senha</label>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              required
            />
          </div>

          {error && <p className="rounded-lg bg-red-500/15 p-2.5 text-xs text-red-300">{error}</p>}

          <button
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 py-3 text-sm font-bold text-white hover:bg-orange-500 disabled:opacity-50"
          >
            <Lock className="h-4 w-4" />
            {loading ? 'Entrando...' : 'Entrar no Painel'}
          </button>
        </form>

        {IS_DEV && (
          <div className="mt-6 border-t border-zinc-800 pt-4">
            <p className="mb-2 text-xs text-zinc-500">Atalhos de desenvolvimento local:</p>
            <div className="flex flex-wrap gap-2">
              {[
                'dono@smashhouse.com',
                'gerente@smashhouse.com',
                'caixa@smashhouse.com',
                'motoboy@smashhouse.com',
                'cozinha@smashhouse.com',
              ].map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => {
                      setEmail(em);
                      setPassword('');
                    }}
                    className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-orange-500"
                  >
                    {em.split('@')[0]}
                  </button>
                )
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
