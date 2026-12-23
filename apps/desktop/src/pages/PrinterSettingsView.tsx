import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Printer,
  Radar,
  RefreshCw,
  Save,
  Usb,
  Wifi,
} from 'lucide-react';
import {
  apiRequest,
  loadBrowserPrinterConfig,
  printOrPreviewReceipt,
  type DesktopPrinterConfig,
  type DiscoveredPrinterDTO,
} from '../lib/api';

export function PrinterSettingsView({
  tenantName,
  onReceiptPreview,
}: {
  tenantName: string;
  onReceiptPreview: (text: string) => void;
}) {
  const [config, setConfig] = useState<DesktopPrinterConfig>(() => loadBrowserPrinterConfig());
  const [discovered, setDiscovered] = useState<DiscoveredPrinterDTO[]>([]);
  const [scanning, setScanning] = useState(false);
  const [autoMsg, setAutoMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState(false);

  const persistConfig = useCallback(async (next: DesktopPrinterConfig) => {
    setConfig(next);
    if (window.desktopAPI) {
      await window.desktopAPI.savePrinterConfig(next);
    } else {
      localStorage.setItem('desktop_printer_config', JSON.stringify(next));
    }
  }, []);

  const runDiscovery = useCallback(
    async (silent = false) => {
      if (!silent) setScanning(true);
      try {
        if (window.desktopAPI) {
          const res = await window.desktopAPI.discoverPrinters();
          setDiscovered(res.printers);
          setConfig(res.config);
          if (res.autoAttached) {
            setAutoMsg(
              `Impressora detectada e conectada automaticamente: ${res.autoAttached.name}!`
            );
          }
        } else {
          // Modo navegador: usa o detector Plug & Play da API local (Windows USB + Rede LAN 9100)
          const res = await apiRequest<{ printers: DiscoveredPrinterDTO[] }>(
            '/api/v1/printers/discover'
          );
          setDiscovered(res.printers);
          const current = loadBrowserPrinterConfig();
          if (current.autoDetectEnabled !== false && current.mode === 'VIRTUAL' && res.printers.length > 0) {
            const best = res.printers.find((p) => p.isLikelyThermal) ?? res.printers[0];
            const updated: DesktopPrinterConfig =
              best.connection === 'NETWORK_ESCPOS' && best.host
                ? {
                    ...current,
                    mode: 'NETWORK_ESCPOS',
                    host: best.host,
                    port: best.port ?? 9100,
                    autoPrintOnOrder: true,
                  }
                : {
                    ...current,
                    mode: 'SYSTEM_USB',
                    deviceName: best.deviceName ?? best.name,
                    autoPrintOnOrder: true,
                  };
            await persistConfig(updated);
            setAutoMsg(`Impressora conectada automaticamente: ${best.name}!`);
          }
        }
      } catch (err) {
        if (!silent) {
          alert(err instanceof Error ? err.message : 'Erro ao buscar impressoras');
        }
      } finally {
        if (!silent) setScanning(false);
      }
    },
    [persistConfig]
  );

  useEffect(() => {
    if (window.desktopAPI) {
      window.desktopAPI.getPrinterConfig().then(setConfig).catch(console.error);
      const off = window.desktopAPI.onPrinterAutoConnected(({ printer, config: nextCfg }) => {
        setConfig(nextCfg);
        setAutoMsg(`Plug & Play: impressora "${printer.name}" conectada automaticamente!`);
        runDiscovery(true);
      });
      runDiscovery(false);
      return off;
    } else {
      runDiscovery(false);
    }
  }, [runDiscovery]);

  const attachPrinter = async (
    p: DiscoveredPrinterDTO,
    station?: 'CHAPA' | 'FRITADEIRA' | 'BEBIDAS' | 'MONTAGEM'
  ) => {
    if (station && p.connection === 'NETWORK_ESCPOS' && p.host) {
      const next: DesktopPrinterConfig = {
        ...config,
        mode: 'NETWORK_ESCPOS',
        stationPrinters: {
          ...config.stationPrinters,
          [station]: { host: p.host, port: p.port ?? 9100 },
        },
      };
      await persistConfig(next);
      setAutoMsg(`Impressora ${p.name} atribuída à estação ${station}!`);
      return;
    }

    const next: DesktopPrinterConfig =
      p.connection === 'NETWORK_ESCPOS' && p.host
        ? {
            ...config,
            mode: 'NETWORK_ESCPOS',
            host: p.host,
            port: p.port ?? 9100,
            autoPrintOnOrder: true,
          }
        : {
            ...config,
            mode: 'SYSTEM_USB',
            deviceName: p.deviceName ?? p.name,
            autoPrintOnOrder: true,
          };

    await persistConfig(next);
    setAutoMsg(`Impressora "${p.name}" definida como impressora principal de comandas!`);
  };

  const handleSave = async () => {
    await persistConfig(config);
    setSavedMsg(true);
    setTimeout(() => setSavedMsg(false), 2000);
  };

  const testPrint = async () => {
    try {
      const res = await printOrPreviewReceipt({
        type: 'KITCHEN',
        station: 'CHAPA',
        tenantName,
        orderNumber: 999,
        channel: 'DELIVERY',
        customerName: 'Teste Impressora Térmica',
        createdAt: new Date().toISOString(),
        items: [
          {
            quantity: 2,
            name: 'Double Smash Cheddar',
            unitPriceCents: 3290,
            modifiers: [
              { name: 'Ao Ponto', type: 'REQUIRED_SINGLE', priceCents: 0 },
              { name: 'Bacon Crocante', type: 'EXTRA', priceCents: 600 },
              { name: 'Sem Cebola', type: 'REMOVAL', priceCents: 0 },
            ],
            notes: 'Teste Plug & Play ESC/POS',
          },
        ],
        subtotalCents: 7780,
        deliveryFeeCents: 600,
        discountCents: 0,
        totalCents: 8380,
        payments: [{ method: 'PIX', amountCents: 8380, status: 'APPROVED' }],
      });
      onReceiptPreview(res.previewText);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao imprimir teste');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black text-white">Impressora Térmica Plug & Play</h2>
          <p className="mt-1 text-xs text-zinc-400">
            Conecte a impressora USB no computador ou na rede (cabo RJ45) — o sistema detecta e
            adiciona automaticamente para impressão de pedidos e cozinha.
          </p>
        </div>
        <button
          onClick={() => runDiscovery(false)}
          disabled={scanning}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-orange-500 disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Procurando impressoras...' : 'Buscar Impressoras (USB + Rede)'}
        </button>
      </div>

      {autoMsg && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs font-bold text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{autoMsg}</span>
        </div>
      )}

      {/* PAINEL DE AUTO-DETECÇÃO PLUG & PLAY */}
      <div className="rounded-2xl border border-orange-500/30 bg-zinc-900/80 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-orange-400" />
            <h3 className="text-sm font-black text-white">
              Impressoras Detectadas Automaticamente ({discovered.length})
            </h3>
          </div>
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={config.autoDetectEnabled !== false}
              onChange={(e) => persistConfig({ ...config, autoDetectEnabled: e.target.checked })}
              className="accent-orange-500"
            />
            Conectar automaticamente ao plugar impressora
          </label>
        </div>

        {discovered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 p-5 text-center text-xs text-zinc-400">
            {scanning
              ? 'Escaneando portas USB do Windows e rede local (TCP 9100)...'
              : 'Nenhuma impressora física conectada neste instante. Assim que você conectar o cabo USB ou cabo de rede da impressora térmica, clique em "Buscar Impressoras" ou aguarde a detecção automática.'}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {discovered.map((p) => {
              const isSelected =
                (p.connection === 'NETWORK_ESCPOS' &&
                  config.mode === 'NETWORK_ESCPOS' &&
                  config.host === p.host) ||
                (p.connection === 'USB_SYSTEM' &&
                  config.mode === 'SYSTEM_USB' &&
                  config.deviceName === (p.deviceName ?? p.name));

              return (
                <div
                  key={p.id}
                  className={`flex flex-col justify-between rounded-xl border p-4 ${
                    isSelected
                      ? 'border-emerald-500 bg-emerald-500/10'
                      : 'border-zinc-800 bg-zinc-950/80'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-black text-white">
                        {p.connection === 'NETWORK_ESCPOS' ? (
                          <Wifi className="h-3.5 w-3.5 text-sky-400" />
                        ) : (
                          <Usb className="h-3.5 w-3.5 text-orange-400" />
                        )}
                        {p.name}
                      </span>
                      {p.isLikelyThermal && (
                        <span className="rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-black text-orange-300">
                          TÉRMICA 80mm
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400">{p.statusLabel}</p>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <button
                      onClick={() => attachPrinter(p)}
                      className={`flex-1 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold ${
                        isSelected
                          ? 'bg-emerald-600 text-white'
                          : 'bg-zinc-800 text-zinc-200 hover:bg-orange-600 hover:text-white'
                      }`}
                    >
                      {isSelected ? 'Ativa (Principal)' : 'Usar em Tudo'}
                    </button>
                    {p.connection === 'NETWORK_ESCPOS' && (
                      <button
                        onClick={() => attachPrinter(p, 'CHAPA')}
                        className="rounded-lg border border-zinc-700 px-2 py-1.5 text-[10px] font-bold text-zinc-300 hover:border-orange-500"
                      >
                        Só Cozinha
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* CONFIGURAÇÃO MANUAL / AVANÇADA */}
      <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: 'SYSTEM_USB', label: 'Impressora USB / Windows' },
              { id: 'NETWORK_ESCPOS', label: 'Rede Ethernet (TCP 9100)' },
              { id: 'VIRTUAL', label: 'Modo Virtual (Tela)' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              onClick={() => setConfig((c) => ({ ...c, mode: m.id }))}
              className={`rounded-xl border py-2.5 text-xs font-bold ${
                config.mode === m.id
                  ? 'border-orange-500 bg-orange-500/20 text-orange-200'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-400'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {config.mode === 'SYSTEM_USB' && (
          <div>
            <label className="mb-1 block text-xs text-zinc-400">
              Nome da Impressora USB conectada no Windows
            </label>
            <input
              value={config.deviceName ?? ''}
              onChange={(e) => setConfig((c) => ({ ...c, deviceName: e.target.value }))}
              placeholder="Ex.: ELGIN i8 (deixe vazio para usar a impressora padrão do Windows)"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
          </div>
        )}

        {config.mode === 'NETWORK_ESCPOS' && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="mb-1 block text-xs text-zinc-400">
                  IP da Impressora Principal (Balcão)
                </label>
                <input
                  value={config.host}
                  onChange={(e) => setConfig((c) => ({ ...c, host: e.target.value }))}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Porta (9100–9109)</label>
                <input
                  type="number"
                  value={config.port}
                  onChange={(e) => setConfig((c) => ({ ...c, port: Number(e.target.value) }))}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
              <p className="mb-2 text-xs font-bold text-zinc-300">
                Roteamento Multi-Impressora por Estação KDS (opcional)
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {(['CHAPA', 'FRITADEIRA', 'BEBIDAS', 'MONTAGEM'] as const).map((st) => (
                  <div key={st} className="flex items-center gap-2 text-xs">
                    <span className="w-24 font-bold text-zinc-400">{st}</span>
                    <input
                      placeholder="Usar principal"
                      value={config.stationPrinters?.[st]?.host ?? ''}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          stationPrinters: {
                            ...c.stationPrinters,
                            [st]: e.target.value
                              ? { host: e.target.value, port: c.stationPrinters?.[st]?.port ?? 9100 }
                              : undefined,
                          },
                        }))
                      }
                      className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            onClick={handleSave}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-500"
          >
            <Save className="h-4 w-4" /> {savedMsg ? 'Salvo!' : 'Salvar Configuração'}
          </button>
          <button
            onClick={testPrint}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 px-4 py-2.5 text-xs font-bold text-white hover:border-orange-500"
          >
            <Printer className="h-4 w-4" /> Imprimir Cupom de Teste
          </button>
        </div>
      </div>
    </div>
  );
}
