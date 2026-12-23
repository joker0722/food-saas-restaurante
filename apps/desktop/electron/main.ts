import path from 'node:path';
import fs from 'node:fs';
import { app, BrowserWindow, ipcMain, session, type IpcMainInvokeEvent } from 'electron';
import {
  printThermalReceipt,
  validatePrinterTarget,
  type PrintableReceipt,
  type PrinterConfig,
} from './printer';
import {
  discoverNetworkEscPosPrinters,
  discoverSystemPrinters,
  type DiscoveredPrinter,
} from './printer-discovery';

let mainWindow: BrowserWindow | null = null;
let knownPrinterIds = new Set<string>();
const ALLOWED_STATIONS = new Set(['CHAPA', 'FRITADEIRA', 'BEBIDAS', 'MONTAGEM'] as const);

async function printViaWindowsSpooler(text: string, deviceName?: string): Promise<void> {
  const printWin = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = `<!doctype html><html><head><meta charset="utf-8"/><style>@page{size:80mm auto;margin:0}body{margin:0;padding:4mm;font-family:'Courier New',monospace;font-size:11px;line-height:1.25;white-space:pre-wrap;color:#000}</style></head><body>${escaped}</body></html>`;

  await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise<void>((resolve, reject) => {
    printWin.webContents.print(
      {
        silent: true,
        printBackground: false,
        deviceName: deviceName || undefined,
      },
      (success, failureReason) => {
        printWin.destroy();
        if (success) resolve();
        else reject(new Error(failureReason || 'Falha ao imprimir na impressora USB/Sistema'));
      }
    );
  });
}

function assertTrustedIpcSender(event: IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? '';
  const allowedDev = process.env.ELECTRON_DEV_URL;
  if (allowedDev && url.startsWith(allowedDev)) return;
  if (url.startsWith('file://')) return;
  throw new Error('Origem IPC não autorizada');
}

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'printer-config.json');
}

function loadPrinterConfig(): PrinterConfig {
  const fallback: PrinterConfig = {
    mode: 'VIRTUAL',
    host: '192.168.0.100',
    port: 9100,
    deviceName: '',
    columns: 42,
    autoPrintOnOrder: true,
    autoDetectEnabled: true,
  };
  try {
    const raw = fs.readFileSync(getConfigPath(), 'utf8');
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

function savePrinterConfigFile(config: PrinterConfig): PrinterConfig {
  fs.writeFileSync(getConfigPath(), JSON.stringify(config, null, 2), 'utf8');
  return config;
}

/**
 * Plug & Play automático: ao conectar uma impressora térmica (USB ou Rede LAN 9100),
 * identifica e já adiciona automaticamente na configuração de impressão.
 */
async function autoDetectAndAttachPrinters(includeNetworkScan: boolean): Promise<{
  printers: DiscoveredPrinter[];
  autoAttached: DiscoveredPrinter | null;
  config: PrinterConfig;
}> {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { printers: [], autoAttached: null, config: loadPrinterConfig() };
  }

  const [usbList, netList] = await Promise.all([
    discoverSystemPrinters(mainWindow.webContents),
    includeNetworkScan ? discoverNetworkEscPosPrinters() : Promise.resolve([]),
  ]);

  const all = [...netList, ...usbList];
  let config = loadPrinterConfig();
  let autoAttached: DiscoveredPrinter | null = null;

  if (config.autoDetectEnabled !== false && all.length > 0) {
    const newlyConnected = all.find((p) => !knownPrinterIds.has(p.id) && p.isLikelyThermal);
    const bestThermal =
      newlyConnected ?? (config.mode === 'VIRTUAL' ? all.find((p) => p.isLikelyThermal) ?? all[0] : null);

    if (bestThermal) {
      if (bestThermal.connection === 'NETWORK_ESCPOS' && bestThermal.host) {
        config = savePrinterConfigFile({
          ...config,
          mode: 'NETWORK_ESCPOS',
          host: bestThermal.host,
          port: bestThermal.port ?? 9100,
          autoPrintOnOrder: true,
        });
        autoAttached = bestThermal;
      } else if (bestThermal.connection === 'USB_SYSTEM' && bestThermal.deviceName) {
        config = savePrinterConfigFile({
          ...config,
          mode: 'SYSTEM_USB',
          deviceName: bestThermal.deviceName,
          autoPrintOnOrder: true,
        });
        autoAttached = bestThermal;
      }
    }
  }

  knownPrinterIds = new Set(all.map((p) => p.id));

  if (autoAttached && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('printer:autoConnected', {
      printer: autoAttached,
      config,
    });
  }

  return { printers: all, autoAttached, config };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#09090b',
    title: 'Food SaaS Desktop — PDV & KDS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  // Bloqueia abertura de janelas externas, <webview> e redirecionamentos não autorizados (anti-RCE / Phishing)
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedDev = process.env.ELECTRON_DEV_URL;
    if (allowedDev && targetUrl.startsWith(allowedDev)) return;
    if (targetUrl.startsWith('file://')) return;
    event.preventDefault();
  });

  const devUrl = process.env.ELECTRON_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

app.whenReady().then(() => {
  // Nega permissões sensíveis do sistema (câmera, microfone, USB, geolocalização) no app Desktop
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  ipcMain.handle('printer:getConfig', (event) => {
    assertTrustedIpcSender(event);
    return loadPrinterConfig();
  });

  ipcMain.handle('printer:saveConfig', (event, config: PrinterConfig) => {
    assertTrustedIpcSender(event);
    if (
      !config ||
      (config.mode !== 'VIRTUAL' &&
        config.mode !== 'NETWORK_ESCPOS' &&
        config.mode !== 'SYSTEM_USB')
    ) {
      throw new Error('Modo de impressão inválido');
    }

    const cleanStations: PrinterConfig['stationPrinters'] = {};
    if (config.stationPrinters && typeof config.stationPrinters === 'object') {
      for (const [key, target] of Object.entries(config.stationPrinters)) {
        if (!ALLOWED_STATIONS.has(key as 'CHAPA' | 'FRITADEIRA' | 'BEBIDAS' | 'MONTAGEM')) {
          continue;
        }
        if (target?.host) {
          const port = Number(target.port) || 9100;
          if (config.mode === 'NETWORK_ESCPOS') {
            validatePrinterTarget(String(target.host), port);
          }
          cleanStations[key as 'CHAPA' | 'FRITADEIRA' | 'BEBIDAS' | 'MONTAGEM'] = {
            host: String(target.host).trim().slice(0, 64),
            port,
          };
        }
      }
    }

    if (config.mode === 'NETWORK_ESCPOS') {
      validatePrinterTarget(String(config.host ?? ''), Number(config.port) || 9100);
    }

    const sanitized: PrinterConfig = {
      mode: config.mode,
      host: String(config.host ?? '').trim().slice(0, 64),
      port: Number(config.port) || 9100,
      deviceName: String(config.deviceName ?? '').trim().slice(0, 120),
      columns: config.columns === 48 ? 48 : 42,
      autoPrintOnOrder: Boolean(config.autoPrintOnOrder),
      autoDetectEnabled: config.autoDetectEnabled !== false,
      stationPrinters: cleanStations,
    };
    savePrinterConfigFile(sanitized);
    return { saved: true, config: sanitized };
  });

  ipcMain.handle('printer:discover', async (event) => {
    assertTrustedIpcSender(event);
    return autoDetectAndAttachPrinters(true);
  });

  ipcMain.handle('printer:print', async (event, receipt: PrintableReceipt) => {
    assertTrustedIpcSender(event);
    const config = loadPrinterConfig();
    return printThermalReceipt(receipt, config, printViaWindowsSpooler);
  });

  ipcMain.handle('app:toggleFullscreen', (event) => {
    assertTrustedIpcSender(event);
    if (!mainWindow) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });

  createWindow();

  // Monitor Plug & Play: assim que conectar uma impressora USB ou Rede, detecta e adiciona automaticamente
  setTimeout(() => {
    autoDetectAndAttachPrinters(true).catch(() => undefined);
  }, 2500);
  setInterval(() => {
    autoDetectAndAttachPrinters(false).catch(() => undefined);
  }, 6000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
