'use client';
import { staffHome, type Staff } from '@/lib/access';


import { useRef, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatBRL, ORDER_STATUS_LABELS, type OrderStatus } from '@food-saas/shared';
import {
  Briefcase,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  LogOut,
  MapPin,
  Package,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch, setStoredAuth } from '@/lib/api';
import { triggerCookieConsentIfNeeded } from './CookieConsentBanner';

export interface CustomerProfile {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  defaultAddress: string | null;
  defaultNeighborhood: string | null;
  addressLat: number | null;
  addressLng: number | null;
  balanceCents: number;
  totalOrders: number;
}

interface CustomerOrderRow {
  id: string;
  number: number;
  trackingToken: string;
  status: OrderStatus;
  totalCents: number;
  createdAt: string;
  items: Array<{ productName: string; quantity: number }>;
}

const IS_DEV = process.env.NODE_ENV !== 'production';

type GoogleIdentity = {
  initialize(options: { client_id: string; callback: (data: { credential: string }) => void }): void;
  renderButton(target: HTMLElement, options: Record<string, string>): void;
};

function GoogleButton({ clientId, submit }: { clientId: string; submit: (token: string) => void }) {
  const target = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const callback = useRef(submit);
  callback.current = submit;
  useEffect(() => {
    const render = () => {
      const identity = (window as Window & { google?: { accounts: { id: GoogleIdentity } } }).google?.accounts.id;
      if (!target.current || !identity) return;
      identity.initialize({ client_id: clientId, callback: ({ credential }) => {
        if (target.current) callback.current(credential);
      } });
      target.current.replaceChildren();
      identity.renderButton(target.current, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', locale: 'pt_BR' });
    };
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = render;
    script.onerror = () => setFailed(true);
    if ((window as Window & { google?: { accounts?: { id?: GoogleIdentity } } }).google?.accounts?.id) render();
    else document.head.appendChild(script);
    return () => { script.remove(); };
  }, [clientId]);
  return failed ? <p role="alert">Google indisponível. Entre com seu WhatsApp.</p> : <div className="flex justify-center" ref={target} />;
}

export function CustomerAccountModal({
  slug,
  customer,
  googleClientId,
  onClose,
  onAuthSuccess,
  onLogout,
}: {
  slug: string;
  customer: CustomerProfile | null;
  googleClientId?: string;
  onClose: () => void;
  onAuthSuccess: (profile: CustomerProfile) => void;
  onLogout: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER' | 'STAFF' | 'GOOGLE_COMPLETE'>('LOGIN');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [lat, setLat] = useState<number | undefined>(undefined);
  const [lng, setLng] = useState<number | undefined>(undefined);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [pendingGoogleProfile, setPendingGoogleProfile] = useState<CustomerProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orders, setOrders] = useState<CustomerOrderRow[]>([]);

  useEffect(() => {
    if (!customer) return;
    apiFetch<{ customer: CustomerProfile; orders: CustomerOrderRow[] }>(
      `/api/v1/public/${slug}/customers/me`
    )
      .then((res) => setOrders(res.orders))
      .catch(() => {});
  }, [customer, slug]);

  const captureGps = () => {
    if (!navigator.geolocation) {
      setGpsStatus('GPS indisponível neste navegador.');
      return;
    }
    setGpsStatus('Obtendo sua localização...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude);
        setLng(pos.coords.longitude);
        setGpsStatus(
          `GPS salvo (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`
        );
      },
      () => setGpsStatus('Permissão de GPS negada. Você pode digitar o endereço normalmente.')
    );
  };

  /**
   * Login com Google: autentica e, se ainda faltar WhatsApp ou endereço, abre o cadastro básico!
   */
  const handleGoogleSignIn = async (idToken: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        customer: CustomerProfile;
        needsProfileCompletion: boolean;
      }>(`/api/v1/public/${slug}/customers/google`, {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      triggerCookieConsentIfNeeded();

      if (res.needsProfileCompletion) {
        setPendingGoogleProfile(res.customer);
        setName(res.customer.name ?? '');
        setLat(res.customer.addressLat ?? undefined);
        setLng(res.customer.addressLng ?? undefined);
        setPhone(res.customer.phone ?? '');
        setAddress(res.customer.defaultAddress ?? '');
        setNeighborhood(res.customer.defaultNeighborhood ?? '');
        setMode('GOOGLE_COMPLETE');
      } else {
        onAuthSuccess(res.customer);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao autenticar com Google');
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteGoogleProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ customer: CustomerProfile }>(
        `/api/v1/public/${slug}/customers/complete-profile`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim().length > 1 ? name.trim() : undefined,
            phone,
            defaultAddress: address,
            defaultNeighborhood: neighborhood || undefined,
            addressLat: lat,
            addressLng: lng,
          }),
        }
      );
      onAuthSuccess(res.customer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao completar cadastro');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'STAFF') {
        // App Unificado: login da equipe roteia automaticamente para o painel exato do cargo!
        const res = await apiFetch<{
          accessToken: string;
          user: Staff;
        }>('/api/v1/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password, tenantSlug: slug }),
        });
        setStoredAuth(res.accessToken, res.user);
        triggerCookieConsentIfNeeded();
        onClose();

        router.replace(staffHome(res.user));
        return;
      }

      if (mode === 'REGISTER') {
        const res = await apiFetch<{ customer: CustomerProfile }>(
          `/api/v1/public/${slug}/customers/register`,
          {
            method: 'POST',
            body: JSON.stringify({
              name,
              phone,
              email,
              password,
              defaultAddress: address || undefined,
              addressLat: lat,
              addressLng: lng,
            }),
          }
        );
        triggerCookieConsentIfNeeded();
        onAuthSuccess(res.customer);
      } else {
        const res = await apiFetch<{ customer: CustomerProfile }>(
          `/api/v1/public/${slug}/customers/login`,
          {
            method: 'POST',
            body: JSON.stringify({ phone, password }),
          }
        );
        triggerCookieConsentIfNeeded();
        onAuthSuccess(res.customer);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao autenticar');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await apiFetch(`/api/v1/public/${slug}/customers/logout`, { method: 'POST' }).catch(() => {});
    onLogout();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div role="dialog" aria-label="Conta" className="account-sheet max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-zinc-800 bg-zinc-900 p-5 pb-7 shadow-2xl sm:rounded-3xl sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <User className="h-5 w-5 shrink-0 text-orange-400" />
            <h3 className="truncate text-lg font-black text-white">
              {customer
                ? 'Minha conta e pedidos'
                : mode === 'GOOGLE_COMPLETE'
                  ? 'Finalize seu Cadastro'
                  : 'Acessar minha conta'}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {customer ? (
          <div className="space-y-5">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 text-xs">
              <p className="text-base font-black text-white">{customer.name}</p>
              <p className="mt-0.5 text-zinc-400">WhatsApp: {customer.phone}</p>
              {customer.email && <p className="text-zinc-500">{customer.email}</p>}
              {customer.defaultAddress && (
                <p className="mt-1.5 flex items-center gap-1 text-zinc-300">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-orange-400" /> {customer.defaultAddress}
                </p>
              )}
              {customer.addressLat && customer.addressLng && (
                <p className="mt-1 text-[11px] text-emerald-400">
                  ✓ GPS cadastrado para entrega exata
                </p>
              )}
            </div>

            <div>
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-zinc-400">
                <Package className="h-4 w-4 text-orange-400" /> Meus Pedidos ({orders.length})
              </h4>
              {orders.length === 0 ? (
                <p className="rounded-xl border border-zinc-800 p-4 text-center text-xs text-zinc-500">
                  Você ainda não fez nenhum pedido nesta loja.
                </p>
              ) : (
                <div className="space-y-2">
                  {orders.map((ord) => (
                    <Link
                      key={ord.id}
                      href={`/pedido/${ord.trackingToken}`}
                      onClick={onClose}
                      className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-xs transition hover:border-orange-500/60"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-2">
                          <span className="font-black text-white">#{ord.number}</span>
                          <span className="rounded bg-orange-500/20 px-2 py-0.5 text-[10px] font-bold text-orange-300">
                            {ORDER_STATUS_LABELS[ord.status]}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-[11px] text-zinc-400">
                          {ord.items.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-black text-emerald-400">{formatBRL(ord.totalCents)}</p>
                        <span className="inline-flex items-center gap-1 text-[10px] text-orange-400">
                          Acompanhar <ExternalLink className="h-3 w-3" />
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <button
              onClick={handleLogout}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 py-2.5 text-xs font-bold text-red-300 hover:bg-red-500/20"
            >
              <LogOut className="h-4 w-4" /> Sair da conta
            </button>
          </div>
        ) : mode === 'GOOGLE_COMPLETE' ? (
          /* CADASTRO BÁSICO PÓS-GOOGLE: SÓ PEDE TELEFONE E ENDEREÇO PARA RECEBER PEDIDOS! */
          <form onSubmit={handleCompleteGoogleProfile} className="space-y-3.5 text-xs">
            <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
              <div>
                <p className="font-black text-emerald-200">Conta Google conectada!</p>
                <p className="text-[11px] text-zinc-300">
                  {pendingGoogleProfile?.email} — informe apenas seu WhatsApp e endereço para
                  receber seus pedidos.
                </p>
              </div>
            </div>

            <div>
              <label className="mb-1 block font-semibold text-zinc-400">Seu Nome</label>
              <input
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <div>
              <label className="mb-1 block font-semibold text-zinc-400">
                WhatsApp / Telefone (com DDD) *
              </label>
              <input
                required type="tel" autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(11) 99999-8888"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <div>
              <label className="mb-1 block font-semibold text-zinc-400">
                Endereço de Entrega (Rua, Número, Compl.) *
              </label>
              <input
                required autoComplete="street-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Ex.: Rua das Flores, 123 - Apto 4"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <div>
              <label className="mb-1 block font-semibold text-zinc-400">Bairro (opcional)</label>
              <input
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                placeholder="Ex.: Centro"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>

            <button
              type="button"
              onClick={captureGps}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-orange-500/40 bg-orange-500/10 py-2.5 font-bold text-orange-300 hover:bg-orange-500/20"
            >
              <Crosshair className="h-4 w-4 shrink-0" /> Salvar Localização GPS Exata
            </button>
            {gpsStatus && <p className="text-[11px] text-emerald-400">{gpsStatus}</p>}

            {error && (
              <p className="rounded-xl bg-red-500/15 p-3 text-xs text-red-300">{error}</p>
            )}

            <button
              disabled={loading}
              className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-black text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {loading ? 'Salvando...' : 'Concluir Cadastro & Pedir Agora'}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            {/* Abas Unificadas: Cliente (Entrar/Criar) + Acesso Equipe (Motoboy/Garçom/Admin no mesmo app!) */}
            <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-zinc-950 p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('LOGIN');
                  setError(null);
                }}
                className={`rounded-xl py-2 text-xs font-extrabold transition ${
                  mode === 'LOGIN' ? 'bg-orange-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('REGISTER');
                  setError(null);
                }}
                className={`rounded-xl py-2 text-xs font-extrabold transition ${
                  mode === 'REGISTER' ? 'bg-orange-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Criar conta
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('STAFF');
                  setError(null);
                }}
                className={`inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-extrabold transition ${
                  mode === 'STAFF' ? 'bg-sky-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Briefcase className="h-3.5 w-3.5" /> Equipe
              </button>
            </div>

            {/* Botão Oficial de Login com Google (apenas para clientes) */}
            {mode !== 'STAFF' && googleClientId && (
              <div className="space-y-3">
                <GoogleButton clientId={googleClientId} submit={handleGoogleSignIn} />
                <div className="flex items-center gap-3 text-[10px] uppercase text-zinc-500">
                  <div className="h-px flex-1 bg-zinc-800" />
                  <span>ou com WhatsApp</span>
                  <div className="h-px flex-1 bg-zinc-800" />
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              {mode === 'STAFF' ? (
                <>
                  <p className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3 text-[11px] text-sky-200">
                    Entre com o e-mail da equipe para abrir sua área de trabalho.
                  </p>
                  <div>
                    <label className="mb-1 block text-zinc-400">E-mail da Equipe</label>
                    <input
                      required
                      autoComplete="username" type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="motoboy@smashhouse.com"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-zinc-400">Senha</label>
                    <input
                      required
                      autoComplete="current-password" type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
                    />
                  </div>
                  {IS_DEV && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {[
                        { l: 'Motoboy', em: 'motoboy@smashhouse.com' },
                        { l: 'Garçom/Caixa', em: 'caixa@smashhouse.com' },
                        { l: 'Dono', em: 'dono@smashhouse.com' },
                      ].map((u) => (
                        <button
                          key={u.em}
                          type="button"
                          onClick={() => {
                            setEmail(u.em);
                            setPassword('');
                          }}
                          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-bold text-zinc-300 hover:border-sky-500"
                        >
                          {u.l}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {mode === 'REGISTER' && (
                    <div>
                      <label className="mb-1 block text-zinc-400">Seu Nome *</label>
                      <input
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Ex.: Maria Silva"
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-zinc-400">WhatsApp (com DDD) *</label>
                    <input
                      required
                      type="tel" autoComplete="tel" value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="(11) 99999-8888"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
                    />
                  </div>

                  {mode === 'REGISTER' && (
                    <>
                      <div>
                        <label className="mb-1 block text-zinc-400">E-mail (opcional)</label>
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="voce@email.com"
                          className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-zinc-400">Endereço padrão de entrega</label>
                        <input
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="Rua, número e complemento"
                          className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
                        />
                      </div>
                      <div>
                        <button
                          type="button"
                          onClick={captureGps}
                          className="flex w-full items-center justify-center gap-2 rounded-xl border border-orange-500/40 bg-orange-500/10 py-2 text-xs font-bold text-orange-300 hover:bg-orange-500/20"
                        >
                          <Crosshair className="h-4 w-4 shrink-0" /> Salvar minha localização GPS
                        </button>
                        {gpsStatus && <p className="mt-1 text-[11px] text-emerald-400">{gpsStatus}</p>}
                      </div>
                    </>
                  )}

                  <div>
                    <label className="mb-1 block text-zinc-400">Senha *</label>
                    <input
                      required
                      type="password"
                      minLength={mode === 'REGISTER' ? 6 : 4}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
                    />
                  </div>
                </>
              )}

              {error && (
                <p className="rounded-xl bg-red-500/15 p-3 text-xs text-red-300">{error}</p>
              )}

              <button
                disabled={loading}
                className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-black text-white disabled:opacity-50 ${
                  mode === 'STAFF'
                    ? 'bg-sky-600 hover:bg-sky-500'
                    : 'bg-orange-600 hover:bg-orange-500'
                }`}
              >
                <UserPlus className="h-4 w-4 shrink-0" />
                {loading
                  ? 'Entrando...'
                  : mode === 'STAFF'
                    ? 'Entrar como Equipe'
                    : mode === 'REGISTER'
                      ? 'Criar Conta & Salvar Dados'
                      : 'Entrar na Conta'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
