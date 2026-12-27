import { useEffect, useState } from 'react';
import type { AuthUserDTO, PermissionKey } from '@food-saas/shared';
import {
  ChefHat,
  Flame,
  LogOut,
  Printer,
  ShoppingCart,
  Truck,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest, clearAuth, getStoredUser, saveAuth } from './lib/api';
import { PdvView } from './pages/PdvView';
import { KdsView } from './pages/KdsView';
import { TablesView } from './pages/TablesView';
import { CashRegisterView } from './pages/CashRegisterView';
import { DispatchView } from './pages/DispatchView';
import { PrinterSettingsView } from './pages/PrinterSettingsView';

type StationMode = 'PDV' | 'TABLES' | 'KDS' | 'CASH' | 'DISPATCH' | 'PRINTER';

export default function App() {
  const [user, setUser] = useState<AuthUserDTO | null>(() => getStoredUser());
  const [selectedMode, setMode] = useState<StationMode>('PDV');
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [printerToast, setPrinterToast] = useState<string | null>(null);
  const [billRequestCount, setBillRequestCount] = useState(0);

  useEffect(() => {
    if (!window.desktopAPI?.onPrinterAutoConnected) return;
    return window.desktopAPI.onPrinterAutoConnected(({ printer }) => {
      setPrinterToast(`Impressora detectada e conectada automaticamente: ${printer.name}`);
      setTimeout(() => setPrinterToast(null), 6000);
    });
  }, []);

  // Login state (em produção inicia sempre vazio sem credenciais embutidas)
  const [apiUrl, setApiUrl] = useState(
    () => localStorage.getItem('desktop_api_url') ?? 'http://localhost:3333'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoading(true);
    localStorage.setItem('desktop_api_url', apiUrl.trim());
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUserDTO }>(
        '/api/v1/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        }
      );
      saveAuth(res.accessToken, res.user);
      setUser(res.user);
      if (res.user.role === 'KITCHEN') setMode('KDS');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Erro ao conectar');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    let disposed = false;
    const refresh = () => apiRequest<{user: AuthUserDTO}>('/api/v1/auth/me')
      .then(res => { if (!disposed) setUser(res.user); })
      .catch(() => {}); // mantém a estação disponível quando estiver offline
    void refresh();
    const timer = setInterval(refresh, 60000);
    return () => { disposed = true; clearInterval(timer); };
  }, [user?.id]);

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-6">
        <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-8">
          <div className="mb-6 flex items-center gap-3">
            <img
              src="/brand/mesaflow-icon.png"
              alt="MesaFlow"
              className="h-11 w-11 shrink-0 rounded-xl border border-orange-500/35 object-cover shadow-lg shadow-orange-600/20"
            />
            <div>
              <h1 className="text-xl font-black text-white">MesaFlow Desktop</h1>
              <p className="text-xs text-zinc-400">
                <span className="font-bold text-orange-400">by WOW Systems</span> · PDV · KDS · Impressão Térmica
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">
                Servidor da API
              </label>
              <input
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-300"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">E-mail</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">Senha</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
              />
            </div>

            {loginError && (
              <p className="rounded-lg bg-red-500/15 p-2.5 text-xs text-red-300">{loginError}</p>
            )}

            <button
              disabled={loading}
              className="w-full rounded-xl bg-orange-600 py-3 text-sm font-black text-white hover:bg-orange-500 disabled:opacity-50"
            >
              {loading ? 'Conectando...' : 'Entrar na Estação'}
            </button>
          </form>

          {import.meta.env.DEV && (
            <div className="mt-5 flex flex-wrap gap-1.5 border-t border-zinc-800 pt-4 text-[11px]">
              {[
                { label: 'Dono', em: 'dono@smashhouse.com' },
                { label: 'Caixa', em: 'caixa@smashhouse.com' },
                { label: 'Cozinha KDS', em: 'cozinha@smashhouse.com' },
              ].map((u) => (
                <button
                  key={u.em}
                  type="button"
                  onClick={() => {
                    setEmail(u.em);
                    setPassword('');
                  }}
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-300 hover:border-orange-500"
                >
                  {u.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const needed: Record<StationMode, PermissionKey> = {
    PDV: 'manage_cash_register', TABLES: 'manage_tables_waiter', KDS: 'view_kds',
    DISPATCH: 'manage_cash_register', CASH: 'manage_cash_register', PRINTER: 'manage_cash_register',
  };
  const allowed = (id:StationMode) => user.role === 'OWNER' || user.permissions?.includes(needed[id]);
  const mode = allowed(selectedMode) ? selectedMode : (Object.keys(needed) as StationMode[]).find(allowed);

  return (
    <div className="flex h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Sidebar fixa da Estação */}
      <aside className="flex w-20 flex-col items-center justify-between border-r border-zinc-800 bg-zinc-900 py-4">
        <div className="flex flex-col items-center gap-3">
          <img
            src="/brand/mesaflow-icon.png"
            alt="MesaFlow"
            title="MesaFlow · by WOW Systems"
            className="h-11 w-11 rounded-xl border border-orange-500/35 object-cover shadow-md shadow-orange-600/20"
          />

          {(
            [
              { id: 'PDV', label: 'PDV', icon: ShoppingCart },
              { id: 'TABLES', label: 'Mesas', icon: Utensils },
              { id: 'KDS', label: 'KDS', icon: ChefHat },
              { id: 'DISPATCH', label: 'Entregas', icon: Truck },
              { id: 'CASH', label: 'Caixa', icon: Wallet },
              { id: 'PRINTER', label: 'Impress.', icon: Printer },
            ] as const
          ).filter(nav => allowed(nav.id)).map((nav) => {
            const Icon = nav.icon;
            return (
              <button
                key={nav.id}
                onClick={() => setMode(nav.id)}
                className={`relative flex w-14 flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-bold transition ${
                  mode === nav.id
                    ? 'bg-orange-600/20 text-orange-400'
                    : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-5 w-5" />
                {nav.label}
                {nav.id === 'TABLES' && billRequestCount > 0 && (
                  <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-black text-white">
                    {billRequestCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => {
            clearAuth();
            setUser(null);
          }}
          title="Sair"
          className="rounded-xl p-2.5 text-zinc-500 hover:bg-zinc-800 hover:text-red-400"
        >
          <LogOut className="h-5 w-5" />
        </button>
      </aside>

      {/* Conteúdo Principal */}
      <div className="flex flex-1 flex-col overflow-hidden">
        <header className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-4 py-2.5 text-xs backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span className="font-extrabold text-white">{user.tenantName}</span>
            <span className="rounded-md border border-orange-500/30 bg-orange-500/10 px-2 py-0.5 text-[10px] font-bold text-orange-300">
              MesaFlow · WOW Systems
            </span>
            <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[10px] font-bold uppercase text-orange-300">
              {mode}
            </span>
          </div>
          <span className="text-zinc-400">
            Operador: <strong className="text-zinc-200">{user.name}</strong> ({user.role})
          </span>
        </header>

        {printerToast && (
          <div className="flex items-center justify-between border-b border-emerald-500/30 bg-emerald-500/15 px-4 py-2 text-xs font-bold text-emerald-200">
            <span>{printerToast}</span>
            <button onClick={() => setPrinterToast(null)} className="text-emerald-300">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-hidden">
          {!mode && <p className="p-6">Seu perfil não tem áreas liberadas nesta estação.</p>}
          {mode === 'PDV' && (
            <PdvView tenantName={user.tenantName} onReceiptPreview={setReceiptPreview} />
          )}
          {mode === 'TABLES' && (
            <TablesView
              tenantName={user.tenantName}
              onReceiptPreview={setReceiptPreview}
              onBillRequestCountChange={setBillRequestCount}
            />
          )}
          {mode === 'KDS' && <KdsView />}
          {mode === 'CASH' && <CashRegisterView />}
          {mode === 'DISPATCH' && <DispatchView />}
          {mode === 'PRINTER' && (
            <PrinterSettingsView
              tenantName={user.tenantName}
              onReceiptPreview={setReceiptPreview}
            />
          )}
        </div>
      </div>

      {/* Modal de Pré-visualização de Cupom Térmico Virtual */}
      {receiptPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-700 bg-zinc-900 p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-bold uppercase text-orange-400">
                Cupom Térmico (80mm)
              </span>
              <button
                onClick={() => setReceiptPreview(null)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="max-h-[70vh] overflow-auto rounded-lg bg-amber-50 p-4 font-mono text-[11px] leading-relaxed text-zinc-900">
              {receiptPreview}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
