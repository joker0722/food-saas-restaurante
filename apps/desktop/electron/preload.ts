import { contextBridge, ipcRenderer } from 'electron';
import type { PrintableReceipt, PrinterConfig } from './printer';
import type { DiscoveredPrinter } from './printer-discovery';

contextBridge.exposeInMainWorld('desktopAPI', {
  isElectron: true,
  getPrinterConfig: (): Promise<PrinterConfig> => ipcRenderer.invoke('printer:getConfig'),
  savePrinterConfig: (config: PrinterConfig): Promise<{ saved: boolean; config: PrinterConfig }> =>
    ipcRenderer.invoke('printer:saveConfig', config),
  discoverPrinters: (): Promise<{
    printers: DiscoveredPrinter[];
    autoAttached: DiscoveredPrinter | null;
    config: PrinterConfig;
  }> => ipcRenderer.invoke('printer:discover'),
  onPrinterAutoConnected: (
    cb: (payload: { printer: DiscoveredPrinter; config: PrinterConfig }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { printer: DiscoveredPrinter; config: PrinterConfig }
    ) => cb(payload);
    ipcRenderer.on('printer:autoConnected', listener);
    return () => {
      ipcRenderer.removeListener('printer:autoConnected', listener);
    };
  },
  printReceipt: (
    receipt: PrintableReceipt
  ): Promise<{ printed: boolean; mode: string; previewText: string }> =>
    ipcRenderer.invoke('printer:print', receipt),
  toggleFullscreen: (): Promise<boolean> => ipcRenderer.invoke('app:toggleFullscreen'),
});
