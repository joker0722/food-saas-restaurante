'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Monitor,
  Printer,
  Radar,
  RefreshCw,
  Smartphone,
  Truck,
  Usb,
  UtensilsCrossed,
  Wifi,
} from 'lucide-react';
import { API_URL, apiFetch } from '@/lib/api';

interface DownloadInfo {
  hasNativeExe: boolean;
  fileName: string;
  downloadUrl: string;
  desktopStationUrl: string;
}

interface DiscoveredPrinter {
  id: string;
  name: string;
  connection: 'USB_SYSTEM' | 'NETWORK_ESCPOS';
  deviceName?: string;
  host?: string;
  port?: number;
  isDefault?: boolean;
  isLikelyThermal: boolean;
  statusLabel: string;
}

export function DownloadsTab({ slug }: { slug: string }) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [info, setInfo] = useState<DownloadInfo | null>(null);
  const [downloading, setDownloading] = useState(false);

  // Auto-detecção Plug & Play de Impressoras direto do Admin
  const [printers, setPrinters] = useState<DiscoveredPrinter[]>([]);
  const [scanning, setScanning] = useState(false);
  const [activePrinterId, setActivePrinterId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const saved = localStorage.getItem('food_saas_active_printer_id');
      return saved || null;
    } catch {
      return null;
    }
  });
  const [printerNotice, setPrinterNotice] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const scanPrinters = useCallback(async (autoAttachIfEmpty = true) => {
    setScanning(true);
    try {
      const res = await apiFetch<{ printers: DiscoveredPrinter[] }>('/api/v1/printers/discover', {
        auth: true,
      });
      setPrinters(res.printers);

      if (autoAttachIfEmpty && res.printers.length > 0) {
        const best = res.printers.find((p) => p.isLikelyThermal) ?? res.printers[0];
        if (!localStorage.getItem('food_saas_active_printer_id')) {
          localStorage.setItem('food_saas_active_printer_id', best.id);
          localStorage.setItem(
            'desktop_printer_config',
            JSON.stringify(
              best.connection === 'NETWORK_ESCPOS' && best.host
                ? {
                    mode: 'NETWORK_ESCPOS',
                    host: best.host,
                    port: best.port ?? 9100,
                    columns: 42,
                    autoPrintOnOrder: true,
                    autoDetectEnabled: true,
                  }
                : {
                    mode: 'SYSTEM_USB',
                    host: '192.168.0.100',
                    port: 9100,
                    deviceName: best.deviceName ?? best.name,
                    columns: 42,
                    autoPrintOnOrder: true,
                    autoDetectEnabled: true,
                  }
            )
          );
          setActivePrinterId(best.id);
          setPrinterNotice(
            `Impressora detectada e adicionada automaticamente: ${best.name} (${best.statusLabel})!`
          );
        }
      }
    } catch {
      // Silencioso se não autorizado ou offline
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    fetch(`${API_URL}/api/v1/downloads/info`, { credentials: "include" })
      .then((r) => r.json())
      .then(setInfo)
      .catch(() => undefined);
    scanPrinters(true);
  }, [scanPrinters]);

  const handleDirectDownload = () => {
    setDownloading(true);
    const url = `${API_URL}/api/v1/downloads/desktop-installer`;
    const a = document.createElement('a');
    a.href = url;
    a.download = info?.fileName ?? 'MesaFlow-PDV-Cozinha-Windows.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => setDownloading(false), 1800);
  };

  const selectPrinter = (p: DiscoveredPrinter) => {
    setActivePrinterId(p.id);
    localStorage.setItem('food_saas_active_printer_id', p.id);
    localStorage.setItem(
      'desktop_printer_config',
      JSON.stringify(
        p.connection === 'NETWORK_ESCPOS' && p.host
          ? {
              mode: 'NETWORK_ESCPOS',
              host: p.host,
              port: p.port ?? 9100,
              columns: 42,
              autoPrintOnOrder: true,
              autoDetectEnabled: true,
            }
          : {
              mode: 'SYSTEM_USB',
              host: '192.168.0.100',
              port: 9100,
              deviceName: p.deviceName ?? p.name,
              columns: 42,
              autoPrintOnOrder: true,
              autoDetectEnabled: true,
            }
      )
    );
    setPrinterNotice(`Impressora "${p.name}" vinculada para impressão automática de pedidos!`);
  };

  const testPrintConnected = async (p: DiscoveredPrinter) => {
    const sample = [
      'MESAFLOW (WOW SYSTEMS) - TESTE DE IMPRESSAO',
      '------------------------------------------',
      'PEDIDO #999 | CANAL: DELIVERY',
      '1x Double Smash Cheddar',
      '  + Ao Ponto | + Bacon',
      '------------------------------------------',
      'IMPRESSORA CONECTADA COM SUCESSO!',
    ].join('\n');

    if (p.connection === 'NETWORK_ESCPOS' && p.host) {
      try {
        await apiFetch('/api/v1/printers/test-print', {
          method: 'POST',
          auth: true,
          body: JSON.stringify({ host: p.host, port: p.port ?? 9100, text: sample }),
        });
        setPrinterNotice(`Cupom de teste enviado para ${p.name} (${p.host}:9100)!`);
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Erro ao enviar teste para impressora de rede');
      }
      return;
    }

    // USB/Windows: imprime direto em formato 80mm via janela oculta
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(
        `<!doctype html><html><head><style>@page{size:80mm auto;margin:0}body{margin:0;padding:4mm;font-family:'Courier New',monospace;font-size:11px;white-space:pre-wrap}</style></head><body>${sample}</body></html>`
      );
      doc.close();
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    }
    setTimeout(() => iframe.remove(), 2500);
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-lg font-black text-white">
          Central de Aplicativos & Impressoras Automáticas (Plug & Play)
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          Baixe os aplicativos em 1 clique e conecte sua impressora USB ou de rede sem complicação.
        </p>
      </div>

      {/* 2 Cards Principais: 1 App Único Mobile (para todos) + 1 App Desktop Windows (PDV/KDS) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 1. APP ÚNICO MOBILE (Cliente, Garçom, Motoboy, Gerente e Dono) */}
        <div className="flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border-2 border-orange-500/45 bg-gradient-to-br from-orange-950/35 via-zinc-900/90 to-zinc-900 p-5 shadow-lg shadow-orange-950/30 sm:p-6">
          <div>
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-600 text-white shadow-lg shadow-orange-600/25">
              <Smartphone className="h-6 w-6" />
            </div>
            <span className="rounded-full bg-orange-500/20 px-2.5 py-0.5 text-[10px] font-black uppercase text-orange-300">
              App Único Mobile · Android & iPhone (PWA)
            </span>
            <h3 className="mt-2 text-lg font-black text-white">
              Um Único Aplicativo para Todos os Perfis
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
              Mesmo aplicativo para <strong>Clientes</strong>, <strong>Motoboys</strong>,{' '}
              <strong>Garçons</strong> e <strong>Gestores</strong>. Ao fazer login pelo botão{' '}
              <em>&ldquo;Entrar&rdquo;</em>, o app identifica o cargo e libera automaticamente o que
              aquela pessoa pode ver conforme a matriz de permissões.
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
                <p className="font-black text-orange-300">Cliente</p>
                <p className="mt-0.5 text-zinc-400">Cardápio, Google Login, Pix, Mesa e GPS</p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
                <p className="font-black text-sky-300">Motoboy</p>
                <p className="mt-0.5 text-zinc-400">GPS ao entrar + rotas Maps/Waze</p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
                <p className="font-black text-amber-300">Garçom / Caixa</p>
                <p className="mt-0.5 text-zinc-400">Pedidos extras na mesa e fechamento</p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
                <p className="font-black text-emerald-300">Dono / Gerente</p>
                <p className="mt-0.5 text-zinc-400">Painel conforme o perfil</p>
              </div>
            </div>
          </div>

          <div className="mt-5 min-w-0 space-y-2.5">
            <div className="flex min-w-0 items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1 truncate text-zinc-300">{origin}/{slug}</span>
              <button
                onClick={() => copyText('unified', `${origin}/${slug}`)}
                className="shrink-0 text-orange-400 hover:text-orange-300"
              >
                {copiedKey === 'unified' ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
            <Link
              href={'/' + slug}
              target="_blank"
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 py-3 text-xs font-black text-white shadow-lg shadow-orange-600/25 hover:brightness-110"
            >
              <Download className="h-4 w-4" /> Abrir & Instalar App Único Mobile
            </Link>

          </div>
        </div>

        {/* 2. App do Dono / Cozinha / PDV — DOWNLOAD REAL EM 1 CLIQUE */}
        <div className="flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border-2 border-emerald-500/40 bg-zinc-900/80 p-5 shadow-lg shadow-emerald-950/30 sm:p-6">
          <div>
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
              <Monitor className="h-6 w-6" />
            </div>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-black uppercase text-emerald-300">
              App Cozinha (KDS) & PDV · Windows
            </span>
            <h3 className="mt-2 text-lg font-black text-white">PDV, KDS & Impressão Automática</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              Baixe o pacote instalador para o computador do caixa e monitor da cozinha. Cria atalho
              na Área de Trabalho, abre em janela própria (sem abas) e detecta impressoras USB e de
              rede automaticamente.
            </p>
          </div>

          <div className="mt-5 space-y-2.5">
            <button
              onClick={handleDirectDownload}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-xs font-black text-white shadow-lg shadow-emerald-600/25 hover:bg-emerald-500"
            >
              <Download className="h-4 w-4" />
              {downloading
                ? 'Iniciando download...'
                : info?.hasNativeExe
                  ? 'Baixar Instalador Windows (.EXE)'
                  : 'Baixar Aplicativo Windows (1 Clique)'}
            </button>
            <a
              href={info?.desktopStationUrl ?? 'http://localhost:5173'}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 py-2.5 text-xs font-bold text-emerald-200 hover:bg-emerald-500/20"
            >
              <ExternalLink className="h-4 w-4" /> Abrir Estação PDV/KDS Agora
            </a>
            <p className="text-[10px] text-zinc-500">
              Após baixar, extraia a pasta e dê duplo clique em{' '}
              <strong className="text-zinc-300">1-Instalar-No-Windows.bat</strong>.
            </p>
          </div>
        </div>
      </div>

      {/* DETECÇÃO AUTOMÁTICA DE IMPRESSORAS PLUG & PLAY */}
      <div className="rounded-2xl border border-orange-500/30 bg-zinc-900/70 p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Radar className="h-5 w-5 text-orange-400" />
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider text-white">
                Impressoras Conectadas — Detecção Automática (Plug & Play)
              </h3>
              <p className="text-xs text-zinc-400">
                Conecte a impressora no USB do PC ou na rede local (RJ45) que o sistema identifica e
                adiciona automaticamente na fila de impressão.
              </p>
            </div>
          </div>
          <button
            onClick={() => scanPrinters(false)}
            disabled={scanning}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-orange-500 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Detectando...' : 'Detectar Impressoras Agora'}
          </button>
        </div>

        {printerNotice && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs font-bold text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{printerNotice}</span>
          </div>
        )}

        {printers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 p-5 text-center text-xs text-zinc-400">
            {scanning
              ? 'Escaneando portas USB do computador e impressoras térmicas na rede local (porta 9100)...'
              : 'Nenhuma impressora física detectada no momento. Plugue o cabo USB ou cabo de rede da impressora e clique em "Detectar Impressoras Agora".'}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {printers.map((p) => {
              const isSelected = activePrinterId === p.id;
              return (
                <div
                  key={p.id}
                  className={`flex flex-col justify-between rounded-xl border p-4 text-xs ${
                    isSelected
                      ? 'border-emerald-500 bg-emerald-500/10'
                      : 'border-zinc-800 bg-zinc-950/70'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-black text-white">
                        {p.connection === 'NETWORK_ESCPOS' ? (
                          <Wifi className="h-3.5 w-3.5 text-sky-400" />
                        ) : (
                          <Usb className="h-3.5 w-3.5 text-orange-400" />
                        )}
                        {p.name}
                      </span>
                      {p.isLikelyThermal && (
                        <span className="rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-black text-orange-300">
                          TÉRMICA
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400">{p.statusLabel}</p>
                  </div>

                  <div className="mt-3 flex gap-2">
                    <button
                      onClick={() => selectPrinter(p)}
                      className={`flex-1 rounded-lg py-1.5 text-[11px] font-extrabold ${
                        isSelected
                          ? 'bg-emerald-600 text-white'
                          : 'bg-zinc-800 text-zinc-200 hover:bg-orange-600 hover:text-white'
                      }`}
                    >
                      {isSelected ? 'Conectada (Ativa)' : 'Usar Impressora'}
                    </button>
                    <button
                      onClick={() => testPrintConnected(p)}
                      className="rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[11px] font-bold text-zinc-300 hover:border-orange-500"
                    >
                      Testar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Guia de Impressora Térmica Compatível */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
        <div className="mb-4 flex items-center gap-2.5">
          <Printer className="h-5 w-5 text-orange-400" />
          <div>
            <h3 className="text-sm font-black uppercase tracking-wider text-white">
              Qual Impressora Térmica Comprar? (Padrão 80mm ESC/POS Ethernet + USB)
            </h3>
            <p className="text-xs text-zinc-400">
              Use impressoras térmicas não fiscais 80mm com protocolo <strong>ESC/POS</strong>,{' '}
              <strong>guilhotina automática</strong> e porta <strong>USB + Ethernet (RJ45)</strong>.
            </p>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {[
            {
              name: 'Elgin i8 / i9 Full (Ethernet + USB)',
              desc: 'Melhor custo-benefício no Brasil, guilhotina automática, bobina 80mm e ESC/POS nativo.',
              price: 'Faixa: R$ 600 – R$ 850',
              url: 'https://lista.mercadolivre.com.br/impressora-termica-elgin-i8-ethernet-80mm',
            },
            {
              name: 'Epson TM-T20X (Ethernet)',
              desc: 'Referência em durabilidade para cozinhas de alto volume. Exija a versão com porta Ethernet.',
              price: 'Faixa: R$ 750 – R$ 1.000',
              url: 'https://lista.mercadolivre.com.br/impressora-termica-epson-tm-t20x-ethernet',
            },
            {
              name: 'Bematech MP-4200 TH / HS (Ethernet)',
              desc: 'Clássica de alta velocidade (até 300mm/s) com corte automático e interface de rede RJ45.',
              price: 'Faixa: R$ 750 – R$ 980',
              url: 'https://lista.mercadolivre.com.br/impressora-termica-bematech-mp-4200-ethernet',
            },
          ].map((pr) => (
            <div
              key={pr.name}
              className="flex flex-col justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 text-xs"
            >
              <div>
                <p className="font-black text-white">{pr.name}</p>
                <p className="mt-1 text-zinc-400">{pr.desc}</p>
                <p className="mt-2 font-bold text-amber-300">{pr.price}</p>
              </div>
              <a
                href={pr.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1 font-bold text-orange-400 hover:underline"
              >
                Ver anúncios no Mercado Livre <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
