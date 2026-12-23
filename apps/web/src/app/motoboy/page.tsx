'use client';
import { can, staffHome, type Staff } from '@/lib/access';


import { useCallback, useEffect, useRef, useState } from 'react';
import { formatBRL } from '@food-saas/shared';
import {
  CheckCircle2,
  Clock,
  Compass,
  Crosshair,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  Radio,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { apiFetch, logoutSession, setStoredAuth } from '@/lib/api';
import { triggerCookieConsentIfNeeded } from '@/components/CookieConsentBanner';

interface CourierDelivery {
  id: string;
  number: number;
  status: 'READY' | 'OUT_FOR_DELIVERY';
  customerName: string;
  customerPhone: string | null;
  deliveryAddress: string | null;
  deliveryNeighborhood: string | null;
  customerLat: number | null;
  customerLng: number | null;
  courierLat: number | null;
  courierLng: number | null;
  estimatedDeliveryMinutes: number | null;
  trafficBufferMinutes: number | null;
  estimatedArrivalAt: string | null;
  dispatchedAt: string | null;
  totalCents: number;
  changeForCents: number | null;
  notes: string | null;
  items: Array<{ productName: string; quantity: number }>;
  payments: Array<{ method: string; status: string; amountCents: number }>;
  googleMapsUrl: string;
  wazeUrl: string;
}

const IS_DEV = process.env.NODE_ENV !== 'production';

function getCurrentGpsPosition(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('GPS indisponível neste navegador/aparelho.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) =>
        reject(
          new Error(
            err.code === 1
              ? 'Permita o acesso ao GPS no celular para poder confirmar a saída da entrega.'
              : 'Não foi possível obter seu sinal GPS agora. Tente novamente em local aberto.'
          )
        ),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5000 }
    );
  });
}

function distance(d:CourierDelivery,c:{lat:number,lng:number}|null){
 if(!c||d.customerLat==null||d.customerLng==null)return Infinity;
 return Math.hypot(d.customerLat-c.lat,(d.customerLng-c.lng)*Math.cos(c.lat*Math.PI/180));
}
export default function MotoboyAppPage() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);

  const [deliveries, setDeliveries] = useState<CourierDelivery[]>([]);
  const [gpsActive, setGpsActive] = useState(false);
  const [gpsConsentCached, setGpsConsentCached] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('motoboy_gps_consent') === 'granted';
  });
  const [gpsError, setGpsError] = useState('');
  const [startingOrderId, setStartingOrderId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [lastCoords, setLastCoords] = useState<{ lat: number; lng: number; at: string } | null>(
    null
  );
  const watchIdRef = useRef<number | null>(null);
  const simTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const flash = (msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => setStatusNotice(null), 5000);
  };

  const loadDeliveries = useCallback(async () => {
    const list = await apiFetch<CourierDelivery[]>('/api/v1/courier/my-deliveries', {
      auth: true,
    });
    setDeliveries(list);
  }, []);

  useEffect(() => {

    apiFetch<{user: Staff}>('/api/v1/auth/me', { auth: true })
      .then(({user}) => {
        if (!can(user, 'access_courier_app')) return window.location.replace(staffHome(user));
        setLoggedIn(true);
        loadDeliveries().catch(console.error);
      })
      .catch(() => setLoggedIn(false));
  }, [loadDeliveries]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (simTimerRef.current) clearInterval(simTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!loggedIn) return;
    const timer = setInterval(() => loadDeliveries().catch(() => {
      setDeliveries([]);
      setLoggedIn(false);
      setLoginErr('Confira sua conexão e o acesso às entregas.');
    }), 30000);
    return () => clearInterval(timer);
  }, [loggedIn, loadDeliveries]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr(null);
    try {
      const res = await apiFetch<{ accessToken: string; user: Staff }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setStoredAuth(res.accessToken, res.user);
      triggerCookieConsentIfNeeded();
      if (!can(res.user, 'access_courier_app')) return window.location.replace(staffHome(res.user));
      setLoggedIn(true);
      await loadDeliveries();
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : 'Falha no login');
    }
  };

  const pushLocation = useCallback(async (lat: number, lng: number) => {
    try {
      const res = await apiFetch<{ updatedAt: string }>('/api/v1/courier/location', {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ lat, lng }),
      });
      setLastCoords({ lat, lng, at: res.updatedAt });
    } catch (err) {
      console.error('Erro ao enviar GPS:', err);
    }
  }, []);

  const startContinuousGpsWatch = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsConsentCached(false);
      setGpsError('Abra o site em HTTPS e ative a localização no aparelho.');
      return;
    }
    if (watchIdRef.current !== null) return;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError('');
        setGpsActive(true);
        localStorage.setItem('motoboy_gps_consent', 'granted');
        setGpsConsentCached(true);
        pushLocation(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        setGpsActive(false);
        if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
        localStorage.removeItem('motoboy_gps_consent');
        setGpsConsentCached(false);
        setGpsError(err.code === 1 ? 'Permissão recusada. Ative a localização nas configurações deste site.' : 'Não foi possível localizar seu aparelho. Tente novamente.');
        flash(err.code === 1 ? 'Ative a localização nas permissões do site e tente novamente.' : 'Sem sinal de GPS. Tente novamente.');
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 15_000 }
    );
  }, [pushLocation]);

  useEffect(() => {
    if (!loggedIn) return;
    startContinuousGpsWatch();
    return () => {
      if (watchIdRef.current !== null) navigator.geolocation?.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    };
  }, [loggedIn, startContinuousGpsWatch]);

  const requestInitialGpsPermission = async () => {
    try {
      const coords = await getCurrentGpsPosition();
      localStorage.setItem('motoboy_gps_consent', 'granted');
      setGpsConsentCached(true);
      setGpsError('');
      await pushLocation(coords.lat, coords.lng);
      startContinuousGpsWatch();
      flash('Localização em tempo real ativada.');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Permita o acesso ao GPS no navegador.');
    }
  };

  const stopAllGps = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setGpsActive(false);
  };

  const toggleLiveGps = () => {
    if (gpsActive) {
      stopAllGps();
      return;
    }
    if (!navigator.geolocation) {
      alert('GPS indisponível neste dispositivo.');
      return;
    }
    startContinuousGpsWatch();
  };

  /**
   * Simulação inteligente de percurso: se o pedido tiver GPS do cliente, caminha suavemente
   * do restaurante até o pino do cliente para testar o mapa de rota ao vivo!
   */
  const startSimulatedRouteToward = (targetLat?: number | null, targetLng?: number | null) => {
    stopAllGps();
    setGpsActive(true);
    const startLat = targetLat ? targetLat - 0.018 : -23.5614;
    const startLng = targetLng ? targetLng - 0.015 : -46.6559;
    const endLat = targetLat ?? startLat + 0.018;
    const endLng = targetLng ?? startLng + 0.015;
    let step = 0;
    const totalSteps = 15;

    pushLocation(startLat, startLng);
    simTimerRef.current = setInterval(() => {
      step = Math.min(totalSteps, step + 1);
      const frac = step / totalSteps;
      const lat = startLat + (endLat - startLat) * frac;
      const lng = startLng + (endLng - startLng) * frac;
      pushLocation(lat, lng);
      if (step >= totalSteps && simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
    }, 3500);
    return { lat: startLat, lng: startLng };
  };

  /**
   * REGRA OBRIGATÓRIA: antes de confirmar a saída para entrega, puxa a localização GPS real
   * do motoboy, calcula a previsão média com folga de trânsito e ativa transmissão contínua!
   */
  const startDeliveryWithGps = async (delivery: CourierDelivery, useSimulatedFallback = false) => {
    setStartingOrderId(delivery.id);
    const maps=useSimulatedFallback?null:window.open('about:blank','_blank');
    if(maps)maps.opener=null;
    try {
      let coords: { lat: number; lng: number };
      if (useSimulatedFallback) {
        coords = startSimulatedRouteToward(delivery.customerLat, delivery.customerLng);
      } else {
        coords = await getCurrentGpsPosition();
      }

      const res = await apiFetch<{
        estimatedDeliveryMinutes: number;
        trafficBufferMinutes: number;
        estimatedArrivalAt: string;
      }>(`/api/v1/courier/orders/${delivery.id}/start`, {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ lat: coords.lat, lng: coords.lng }),
      });

      if(maps)maps.location.replace(delivery.googleMapsUrl);
      setLastCoords({ lat: coords.lat, lng: coords.lng, at: new Date().toISOString() });
      if (!useSimulatedFallback) {
        startContinuousGpsWatch();
      }
      await loadDeliveries();
      const arrivalTime = new Date(res.estimatedArrivalAt).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      flash(
        `Saída confirmada com GPS! Cliente avisado — chegada prevista ${arrivalTime} (~${res.estimatedDeliveryMinutes} min com +${res.trafficBufferMinutes} min de folga p/ trânsito).`
      );
    } catch (err) {
      maps?.close();alert(err instanceof Error ? err.message : 'É necessário ativar o GPS antes de sair para entrega');
    } finally {
      setStartingOrderId(null);
    }
  };

  const completeDelivery = async (orderId: string) => {
    await apiFetch(`/api/v1/orders/${orderId}/status`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify({ status: 'COMPLETED' }),
    });
    await loadDeliveries();
    flash('Entrega concluída com sucesso!');
  };

  if (!loggedIn) {
    return (
      <main className="flex min-h-screen items-center justify-center px-4 text-zinc-100">
        <div className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl sm:p-8">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-600 text-white">
              <Truck className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-black text-white">App do Motoboy</h1>
              <p className="text-xs text-zinc-400">
                Saída com GPS obrigatório, rotas Maps/Waze e ETA ao vivo
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-3.5">
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="E-mail do entregador"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
            />
            <input
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Senha"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
            />
            {loginErr && (
              <p className="rounded-lg bg-red-500/15 p-2.5 text-xs text-red-300">{loginErr}</p>
            )}
            <button className="w-full rounded-xl bg-sky-600 py-3 text-sm font-black text-white hover:bg-sky-500">
              Entrar como Entregador
            </button>
          </form>

          {IS_DEV && (
            <div className="mt-5 border-t border-zinc-800 pt-4">
              <button
                type="button"
                onClick={() => {
                  setEmail('motoboy@smashhouse.com');
                  setPassword('');
                }}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2 text-xs text-zinc-300 hover:border-sky-500"
              >
                Preencher conta demo (motoboy@smashhouse.com)
              </button>
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="staff-mobile min-h-screen w-full overflow-x-clip pb-24 text-zinc-100">
      <header className="sticky top-0 z-20 border-b border-zinc-800 bg-zinc-950/90 px-4 py-3.5 backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white">
              <Truck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-black text-white">Minhas entregas</h1>
              <p className="truncate text-[11px] text-zinc-400">
                {gpsActive ? '● GPS ativo' : 'GPS inativo'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              aria-label="Atualizar entregas" onClick={() => loadDeliveries()}
              className="rounded-xl border border-zinc-800 p-2 text-zinc-300 hover:text-white"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              aria-label="Sair" onClick={async () => {
                stopAllGps();
                await logoutSession();
                setLoggedIn(false);
              }}
              className="rounded-xl border border-zinc-800 p-2 text-zinc-300 hover:text-red-400"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
        <a href="/hub" className="mx-auto flex min-h-11 max-w-2xl items-center text-sm font-bold text-sky-300">← Minhas áreas</a>
      </header>

      <div className="mx-auto max-w-2xl space-y-5 px-4 py-5">
        {/* Solicitação automática de Localização em Tempo Real na entrada (salva em cache!) */}
        {!gpsConsentCached && (
          <div className="rounded-3xl border-2 border-sky-500/60 bg-gradient-to-br from-sky-950/70 via-zinc-900 to-emerald-950/40 p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-300">
                <Crosshair className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-black text-white">
                  Permitir Localização em Tempo Real
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                  Para receber rotas e mostrar sua localização ao vivo no mapa dos clientes,
                  permita a localização nas configurações do site. Mantenha o app aberto durante a entrega.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {gpsError && <p role="alert" className="w-full text-xs text-amber-200">{gpsError}</p>}
              <button
                onClick={requestInitialGpsPermission}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-3 text-xs font-black text-white shadow-lg shadow-sky-600/30 hover:bg-sky-500"
              >
                <Crosshair className="h-4 w-4 shrink-0" /> Ativar localização
              </button>

            </div>
          </div>
        )}

        {statusNotice && (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/15 p-3.5 text-xs font-bold text-emerald-200">
            {statusNotice}
          </div>
        )}

        {/* Painel de Transmissão GPS */}
        <div className="rounded-2xl border border-sky-500/30 bg-sky-950/20 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-black text-white">
                <Radio className={`h-4 w-4 shrink-0 ${gpsActive ? 'animate-pulse text-emerald-400' : 'text-sky-400'}`} />
                Localização
              </p>
              <p className="mt-0.5 text-xs text-zinc-400">
                {lastCoords
                  ? `Último envio às ${new Date(lastCoords.at).toLocaleTimeString('pt-BR')}`
                  : 'Aguardando sinal do GPS'}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button
                onClick={toggleLiveGps}
                className={`rounded-xl px-4 py-2 text-xs font-black text-white ${
                  gpsActive ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {gpsActive ? 'Parar GPS' : 'Ativar GPS'}
              </button>
              {IS_DEV && (
                <button
                  onClick={() => {
                    const active = deliveries.find((x) => x.status === 'OUT_FOR_DELIVERY') ?? deliveries[0];
                    startSimulatedRouteToward(active?.customerLat, active?.customerLng);
                  }}
                  className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-xs font-bold text-sky-200"
                >
                  Simular Percurso
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {['OUT_FOR_DELIVERY','READY'].map(status=><div key={status} className="flex items-center justify-between rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3">
            <span className="text-sm font-semibold">{status==='READY'?'Para retirar':'Em rota'}</span>
            <strong className={status==='READY'?'text-xl text-emerald-300':'text-xl text-sky-300'}>{deliveries.filter(d=>d.status===status).length}</strong>
          </div>)}
        </div>
        {/* Lista de Entregas */}
        {deliveries.length === 0 ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-10 text-center text-sm text-zinc-500">
            Nenhuma entrega pronta ou em rota no momento.
          </div>
        ) : (
          <div className="space-y-4">
            {[...deliveries].sort((a,b)=>Number(b.status==='OUT_FOR_DELIVERY')-Number(a.status==='OUT_FOR_DELIVERY')||(a.deliveryNeighborhood??'').localeCompare(b.deliveryNeighborhood??'')||distance(a,lastCoords)-distance(b,lastCoords)).map((d) => {
              const isOut = d.status === 'OUT_FOR_DELIVERY';
              const isStarting = startingOrderId === d.id;
              const pendingCash = d.payments.find(
                (p) => p.status === 'PENDING' && p.method !== 'PIX'
              );
              return (
                <div
                  key={d.id}
                  className={`rounded-2xl border p-4 sm:p-5 ${
                    isOut
                      ? 'border-sky-500/50 bg-zinc-900'
                      : 'border-emerald-500/30 bg-zinc-900/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-black text-white">#{d.number}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
                          isOut
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {isOut ? 'EM ROTA' : 'Para retirar'}
                      </span>
                    </div>
                    <span className="text-base font-black text-emerald-400">
                      {formatBRL(d.totalCents)}
                    </span>
                  </div>

                  {isOut && d.estimatedDeliveryMinutes && (
                    <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                      <Clock className="h-4 w-4 shrink-0 text-sky-400" />
                      <span>
                        Previsão cliente:{' '}
                        <strong>
                          ~{d.estimatedDeliveryMinutes} min
                          {d.estimatedArrivalAt
                            ? ` (${new Date(d.estimatedArrivalAt).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })})`
                            : ''}
                        </strong>
                        {d.trafficBufferMinutes ? ` · +${d.trafficBufferMinutes}m trânsito` : ''}
                      </span>
                    </div>
                  )}

                  <div className="mt-3 space-y-2 text-sm text-zinc-300">
                    <p className="font-bold text-white">{d.customerName}</p>
                    {d.deliveryAddress && (
                      <p className="flex items-start gap-1.5 text-zinc-300">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-400" />
                        <span>
                          {d.deliveryAddress}
                          {d.deliveryNeighborhood ? ` — ${d.deliveryNeighborhood}` : ''}
                        </span>
                      </p>
                    )}
                    {d.customerLat && d.customerLng && (
                      <p className="text-[11px] font-semibold text-emerald-400">
                        ✓ Pin GPS exato enviado pelo cliente!
                      </p>
                    )}
                    {d.customerPhone && (
                      <a
                        href={`tel:${d.customerPhone}`}
                        className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5" /> {d.customerPhone}
                      </a>
                    )}
                    {pendingCash && (
                      <p className="rounded-lg bg-amber-500/15 px-2.5 py-1.5 font-bold text-amber-300">
                        Cobrar na entrega ({pendingCash.method}): {formatBRL(pendingCash.amountCents)}
                        {d.changeForCents ? ` · Troco para ${formatBRL(d.changeForCents)}` : ''}
                      </p>
                    )}
                  </div>

                  {/* Botões de Rota GPS (Google Maps + Waze) */}
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <a
                      href={d.googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 py-2.5 text-xs font-bold text-white hover:border-sky-500"
                    >
                      <Navigation className="h-4 w-4 shrink-0 text-sky-400" /> Google Maps
                    </a>
                    <a
                      href={d.wazeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 py-2.5 text-xs font-bold text-white hover:border-cyan-400"
                    >
                      <Compass className="h-4 w-4 shrink-0 text-cyan-400" /> Waze
                    </a>
                  </div>

                  <div className="mt-3 space-y-2">
                    {!isOut ? (
                      <>
                        <button
                          disabled={isStarting}
                          onClick={() => startDeliveryWithGps(d, false)}
                          className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 py-3 text-xs font-black uppercase text-white hover:bg-sky-500 disabled:opacity-60"
                        >
                          <Crosshair className="h-4 w-4 shrink-0" />
                          {isStarting
                            ? 'Puxando seu GPS e calculando rota...'
                            : 'Iniciar entrega'}
                        </button>
                        {IS_DEV && (
                          <button
                            disabled={isStarting}
                            onClick={() => startDeliveryWithGps(d, true)}
                            className="w-full rounded-xl border border-sky-500/30 bg-sky-500/10 py-2 text-[11px] font-bold text-sky-200 hover:bg-sky-500/20"
                          >
                            [Dev] Usar GPS Simulado & Iniciar Percurso no Mapa
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        onClick={() => completeDelivery(d.id)}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-xs font-black uppercase text-white hover:bg-emerald-500"
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0" /> Confirmar entrega
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
