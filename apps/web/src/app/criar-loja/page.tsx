'use client';
import { triggerCookieConsentIfNeeded } from '@/components/CookieConsentBanner';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, Flame, Rocket } from 'lucide-react';
import { apiFetch, setStoredAuth } from '@/lib/api';

export default function CreateStorePage() {
  const router = useRouter();
  const [storeName, setStoreName] = useState('');
  const [slug, setSlug] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [planCode, setPlanCode] = useState<'ESSENCIAL' | 'PRO' | 'ENTERPRISE'>('PRO');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleStoreNameChange = (value: string) => {
    setStoreName(value);
    const autoSlug = value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    setSlug(autoSlug);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ accessToken: string; user: unknown }>(
        '/api/v1/public/saas/register',
        {
          method: 'POST',
          body: JSON.stringify({
            storeName,
            slug,
            ownerName,
            email,
            password,
            phone,
            planCode,
          }),
        }
      );
      setStoredAuth(res.accessToken, res.user);
      triggerCookieConsentIfNeeded();
      router.push('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar estabelecimento');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-zinc-950 px-4 py-12 text-zinc-100">
      <div className="mx-auto max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-900 p-8">
        <div className="mb-6 flex items-center gap-2.5 text-orange-400">
          <Flame className="h-7 w-7" />
          <div>
            <h1 className="text-2xl font-black text-white">Crie sua Loja no Food SaaS</h1>
            <p className="text-xs text-zinc-400">
              14 dias grátis sem comissão por pedido · Cardápio Pix + PDV + KDS + Margem/DRE
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">
                Nome da Hamburgueria / Restaurante
              </label>
              <input
                required
                value={storeName}
                onChange={(e) => handleStoreNameChange(e.target.value)}
                placeholder="Ex.: Brasa Smash Burger"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">
                Link do Cardápio (/{slug || 'sua-loja'})
              </label>
              <input
                required
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="brasa-smash"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-orange-300"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">Seu Nome</label>
              <input
                required
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="Nome completo"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">WhatsApp</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(11) 99999-9999"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">E-mail de Acesso</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="dono@sualoja.com"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">
                Senha (mín. 6 caracteres)
              </label>
              <input
                required
                minLength={6}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              />
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold text-zinc-400">Escolha o Plano de Teste</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {(
                [
                  { code: 'ESSENCIAL', price: 'R$ 129/mês', desc: 'Cardápio + Pix + 1 PDV' },
                  { code: 'PRO', price: 'R$ 249/mês', desc: '+ KDS, CMV, Cupons e Motoboy' },
                  { code: 'ENTERPRISE', price: 'R$ 499/mês', desc: '+ Mesas QR e Multi-Filial' },
                ] as const
              ).map((p) => (
                <button
                  key={p.code}
                  type="button"
                  onClick={() => setPlanCode(p.code)}
                  className={`rounded-xl border p-3 text-left transition ${
                    planCode === p.code
                      ? 'border-orange-500 bg-orange-500/15'
                      : 'border-zinc-800 bg-zinc-950'
                  }`}
                >
                  <p className="text-xs font-black text-white">{p.code}</p>
                  <p className="text-xs font-bold text-orange-300">{p.price}</p>
                  <p className="mt-1 text-[11px] text-zinc-400">{p.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {error && <p className="rounded-xl bg-red-500/15 p-3 text-xs text-red-300">{error}</p>}

          <button
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3.5 text-sm font-black text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Rocket className="h-4 w-4" />
            {loading ? 'Criando sua estrutura...' : 'Criar Minha Loja Agora (14 Dias Grátis)'}
          </button>

          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-zinc-500">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            Já tem conta?{' '}
            <Link href="/login" className="text-orange-400 underline">
              Entrar
            </Link>
          </p>
        </form>
      </div>
    </main>
  );
}
