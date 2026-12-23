'use client';
import {Alerts} from '@/components/Alerts';
import {Wallet} from '@/components/Wallet';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  formatBRL,
  ORDER_STATUS_LABELS,
  type OrderDTO,
  type OrderStatus,
} from '@food-saas/shared';
import {
  CheckCircle2,
  Clock,
  Copy,
  Flame,
  MapPin,
  QrCode,
  Radio,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { API_URL, apiFetch } from '@/lib/api';
import { LiveDeliveryMap } from '@/components/LiveDeliveryMap';

const STEPS: OrderStatus[] = ['PAID', 'IN_KITCHEN', 'READY', 'OUT_FOR_DELIVERY', 'COMPLETED'];

interface RoutePayload {
  courier: { lat: number; lng: number } | null;
  customer: { lat: number; lng: number } | null;
  points: Array<[number, number]>;
  distanceKm: number | null;
  estimatedDeliveryMinutes: number | null;
  trafficBufferMinutes: number | null;
  estimatedArrivalAt: string | null;
}

export default function LiveOrderTrackingPage({
  params,
}: {
  params: Promise<{ trackingToken: string }>;
}) {
  const { trackingToken } = use(params);
  const [data, setData] = useState<{ tenant: { name: string; slug: string }; order: OrderDTO } | null>(
    null
  );
  const [liveGps, setLiveGps] = useState<{
    lat: number;
    lng: number;
    updatedAt: string;
    distanceKm?: number | null;
    estimatedDeliveryMinutes?: number | null;
    trafficBufferMinutes?: number | null;
    estimatedArrivalAt?: string | null;
  } | null>(null);
  const [routeData, setRouteData] = useState<RoutePayload | null>(null);
  const [copied, setCopied] = useState(false);
  const [simulating, setSimulating] = useState(false);

  const loadRoute = useCallback(async () => {
    try {
      const r = await apiFetch<RoutePayload>(
        `/api/v1/public/orders/track/${trackingToken}/route`
      );
      setRouteData(r);
    } catch {
      // ignora erro temporário de rota
    }
  }, [trackingToken]);

  const load = useCallback(async () => {
    const res = await apiFetch<{ tenant: { name: string; slug: string }; order: OrderDTO }>(
      `/api/v1/public/orders/track/${trackingToken}`
    );
    setData(res);
    if (res.order.courierLat && res.order.courierLng) {
      setLiveGps({
        lat: res.order.courierLat,
        lng: res.order.courierLng,
        updatedAt: res.order.courierLocationUpdatedAt ?? new Date().toISOString(),
        estimatedDeliveryMinutes: res.order.estimatedDeliveryMinutes,
        trafficBufferMinutes: res.order.trafficBufferMinutes,
        estimatedArrivalAt: res.order.estimatedArrivalAt,
      });
      loadRoute();
    }
  }, [trackingToken, loadRoute]);

  useEffect(() => {
    load().catch(console.error);

    const sse = new EventSource(`${API_URL}/api/v1/public/orders/track/${trackingToken}/stream`);
    const refresh = () => load().catch(console.error);
    sse.addEventListener('order.paid', refresh);
    sse.addEventListener('order.updated', refresh);
    sse.addEventListener('order.item_updated', refresh);
    sse.addEventListener('order.canceled', refresh);
    sse.addEventListener('courier.location', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as {
          data?: {
            lat?: number;
            lng?: number;
            updatedAt?: string;
            distanceKm?: number | null;
            estimatedDeliveryMinutes?: number | null;
            trafficBufferMinutes?: number | null;
            estimatedArrivalAt?: string | null;
          };
        };
        if (parsed.data?.lat && parsed.data?.lng) {
          setLiveGps({
            lat: parsed.data.lat,
            lng: parsed.data.lng,
            updatedAt: parsed.data.updatedAt ?? new Date().toISOString(),
            distanceKm: parsed.data.distanceKm,
            estimatedDeliveryMinutes: parsed.data.estimatedDeliveryMinutes,
            trafficBufferMinutes: parsed.data.trafficBufferMinutes,
            estimatedArrivalAt: parsed.data.estimatedArrivalAt,
          });
          loadRoute();
        }
      } catch {
        refresh();
      }
    });

    return () => sse.close();
  }, [load, loadRoute, trackingToken]);

  const simulatePix = async (paymentId: string) => {
    setSimulating(true);
    try {
      await apiFetch(`/api/v1/dev/pix/${paymentId}/simulate`, {
        method: 'POST',
        body: JSON.stringify({ status: 'APPROVED', trackingToken }),
      });
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao simular Pix');
    } finally {
      setSimulating(false);
    }
  };

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-400">
        Carregando acompanhamento do pedido...
      </div>
    );
  }

  const { order, tenant } = data;
  const pendingPix = order.payments.find((p) => p.method === 'PIX' && p.status === 'PENDING');
  const currentStepIdx = STEPS.indexOf(order.status);

  const etaMin =
    liveGps?.estimatedDeliveryMinutes ??
    routeData?.estimatedDeliveryMinutes ??
    order.estimatedDeliveryMinutes ??
    null;
  const trafficBuf =
    liveGps?.trafficBufferMinutes ??
    routeData?.trafficBufferMinutes ??
    order.trafficBufferMinutes ??
    null;
  const arrivalIso =
    liveGps?.estimatedArrivalAt ??
    routeData?.estimatedArrivalAt ??
    order.estimatedArrivalAt ??
    null;
  const distanceKm = liveGps?.distanceKm ?? routeData?.distanceKm ?? null;

  const customerCoords =
    order.customerLat && order.customerLng
      ? { lat: order.customerLat, lng: order.customerLng }
      : routeData?.customer ?? null;

  return (
    <main className="min-h-screen w-full overflow-x-clip px-4 py-8 pb-24 text-zinc-100">
      <Wallet slug={tenant.slug} refresh={order.status}/><div className="mx-auto mb-3 max-w-lg"><Alerts token={trackingToken}/></div>
      <div className="mx-auto max-w-2xl space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold uppercase tracking-wider text-orange-400">
              {tenant.name}
            </p>
            <h1 className="text-2xl font-black text-white sm:text-3xl">Pedido #{order.number}</h1>
          </div>
          <button
            onClick={() => load()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-300 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Atualizar
          </button>
        </div>

        {/* Bloco Pix Pendente */}
        {order.status === 'PENDING_PAYMENT' && pendingPix && (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/20 p-5 text-center sm:p-6">
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
              <QrCode className="h-4 w-4" /> Aguardando Pagamento Pix
            </div>
            <p className="text-sm text-zinc-300">
              Pague {formatBRL(pendingPix.amountCents)} via QR Code ou Copia e Cola para enviar seu
              pedido automaticamente para a cozinha!
            </p>

            {pendingPix.pixQrCode && (
              <img
                src={pendingPix.pixQrCode}
                alt="QR Code Pix"
                className="mx-auto my-4 h-48 w-48 rounded-xl border-4 border-white bg-white p-1"
              />
            )}

            {pendingPix.pixCopyPaste && (
              <div className="mx-auto flex max-w-md items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-2">
                <input
                  readOnly
                  value={pendingPix.pixCopyPaste}
                  className="min-w-0 flex-1 truncate bg-transparent px-2 text-xs text-zinc-300 focus:outline-none"
                />
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(pendingPix.pixCopyPaste ?? '');
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-zinc-700"
                >
                  <Copy className="h-3.5 w-3.5" /> {copied ? 'Copiado!' : 'Copiar'}
                </button>
              </div>
            )}

            {pendingPix.provider === 'SIMULATOR' && (
              <button
                disabled={simulating}
                onClick={() => simulatePix(pendingPix.id)}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {simulating ? 'Processando Webhook...' : 'Simular Pagamento Pix Aprovado (Dev)'}
              </button>
            )}
          </div>
        )}

        {/* Barra de Progresso ao Vivo */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Status em Tempo Real
            </span>
            <span className="rounded-full bg-orange-500/20 px-3 py-1 text-xs font-bold text-orange-300">
              {ORDER_STATUS_LABELS[order.status]}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
            {STEPS.map((st, idx) => {
              const reached = currentStepIdx >= idx;
              return (
                <div key={st} className="text-center">
                  <div
                    className={`mx-auto mb-1.5 h-2 rounded-full ${
                      reached ? 'bg-emerald-500' : 'bg-zinc-800'
                    }`}
                  />
                  <span
                    className={`block text-[10px] font-semibold leading-tight sm:text-[11px] ${
                      reached ? 'text-white' : 'text-zinc-500'
                    }`}
                  >
                    {ORDER_STATUS_LABELS[st]}
                  </span>
                </div>
              );
            })}
          </div>

          {order.courierName && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-300">
              <span className="flex items-center gap-2">
                <Truck className="h-4 w-4 shrink-0" /> Entregador: <strong>{order.courierName}</strong>
              </span>
              {order.dispatchedAt && (
                <span className="text-[11px] text-sky-200/80">
                  Saiu às {new Date(order.dispatchedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Cartão de Previsão de Chegada com Folga de Trânsito + Mapa de Rota ao Vivo */}
        {(order.status === 'OUT_FOR_DELIVERY' || liveGps) && (
          <div className="overflow-hidden rounded-2xl border border-sky-500/40 bg-zinc-900/80">
            <div className="border-b border-zinc-800 p-4 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Radio className="h-4 w-4 animate-pulse text-emerald-400" />
                  <span className="text-xs font-black uppercase tracking-wider text-white">
                    Rota do Motoboy ao Vivo
                  </span>
                </div>
                {distanceKm !== null && (
                  <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-bold text-emerald-300">
                    {distanceKm.toFixed(1)} km até você
                  </span>
                )}
              </div>

              {/* Estimativa de chegada com folga de trânsito */}
              {etaMin !== null && order.status === 'OUT_FOR_DELIVERY' && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 shrink-0 text-emerald-400" />
                    <div className="text-xs">
                      <p className="font-black text-white">
                        Chegada prevista:{' '}
                        <span className="text-emerald-300">
                          {arrivalIso
                            ? new Date(arrivalIso).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : `em ~${etaMin} min`}
                        </span>
                      </p>
                      <p className="text-[11px] text-zinc-300">
                        ~{etaMin} min de percurso
                        {trafficBuf ? ` (já inclui +${trafficBuf} min de folga p/ trânsito)` : ''}
                      </p>
                    </div>
                  </div>
                  {liveGps && (
                    <span className="text-[10px] text-zinc-400">
                      GPS: {new Date(liveGps.updatedAt).toLocaleTimeString('pt-BR')}
                    </span>
                  )}
                </div>
              )}
            </div>

            {liveGps ? (
              <LiveDeliveryMap
                courier={{ lat: liveGps.lat, lng: liveGps.lng }}
                customer={customerCoords}
                routePoints={routeData?.points ?? []}
              />
            ) : (
              <div className="flex h-40 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-zinc-400">
                <MapPin className="h-7 w-7 text-sky-400" />
                <p>
                  Seu pedido saiu para entrega! Aguardando o sinal GPS inicial do entregador para
                  traçar a rota no mapa.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Resumo dos Itens */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 sm:p-6">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-white">
            <Flame className="h-4 w-4 text-orange-400" /> Itens do Pedido
          </h2>
          <div className="divide-y divide-zinc-800">
            {order.items.map((it) => (
              <div key={it.id} className="flex justify-between gap-2 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-white">
                    {it.quantity}x {it.productName}
                  </p>
                  {it.modifiers.length > 0 && (
                    <p className="text-xs text-zinc-400">
                      {it.modifiers.map((m) => m.name).join(' · ')}
                    </p>
                  )}
                </div>
                <span className="shrink-0 font-semibold text-zinc-200">
                  {formatBRL(it.unitPriceCents * it.quantity)}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex justify-between border-t border-zinc-800 pt-3 text-base font-black">
            <span>Total</span>
            <span className="text-emerald-400">{formatBRL(order.totalCents)}</span>
          </div>
        </div>

        <Link
          href={`/${tenant.slug}`}
          className="block text-center text-sm font-semibold text-orange-400 hover:underline"
        >
          ← Voltar ao cardápio de {tenant.name}
        </Link>
      </div>
    </main>
  );
}
