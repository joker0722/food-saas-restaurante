import { useCallback, useEffect, useState } from 'react';
import { formatBRL } from '@food-saas/shared';
import { ArrowDownCircle, ArrowUpCircle, Lock, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface CurrentCash {
  open: boolean;
  register: {
    id: string;
    openingCents: number;
    openedAt: string;
    openedBy: { name: string };
    movements: Array<{
      id: string;
      type: 'SUPPLY' | 'WITHDRAWAL';
      amountCents: number;
      reason: string;
      createdAt: string;
      user: { name: string };
    }>;
  } | null;
}

export function CashRegisterView() {
  const [cash, setCash] = useState<CurrentCash | null>(null);
  const [openingReais, setOpeningReais] = useState('150,00');
  const [movType, setMovType] = useState<'SUPPLY' | 'WITHDRAWAL'>('WITHDRAWAL');
  const [movAmount, setMovAmount] = useState('');
  const [movReason, setMovReason] = useState('');
  const [closingReais, setClosingReais] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [lastCloseMsg, setLastCloseMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiRequest<CurrentCash>('/api/v1/cash-register/current');
    setCash(res);
  }, []);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  const openCash = async () => {
    const openingCents = Math.round(Number(openingReais.replace(',', '.')) * 100);
    await apiRequest('/api/v1/cash-register/open', {
      method: 'POST',
      body: JSON.stringify({ openingCents }),
    });
    setLastCloseMsg(null);
    await load();
  };

  const addMovement = async () => {
    const amountCents = Math.round(Number(movAmount.replace(',', '.')) * 100);
    if (!amountCents || movReason.trim().length < 3) {
      alert('Informe valor e justificativa (mín. 3 caracteres).');
      return;
    }
    await apiRequest('/api/v1/cash-register/movements', {
      method: 'POST',
      body: JSON.stringify({ type: movType, amountCents, reason: movReason.trim() }),
    });
    setMovAmount('');
    setMovReason('');
    await load();
  };

  const closeBlind = async () => {
    const closingCents = Math.round(Number(closingReais.replace(',', '.')) * 100);
    if (!Number.isFinite(closingCents) || closingCents < 0) return;
    await apiRequest('/api/v1/cash-register/close', {
      method: 'POST',
      body: JSON.stringify({ closingCents, closingNotes: closingNotes.trim() || undefined }),
    });
    setClosingReais('');
    setClosingNotes('');
    setLastCloseMsg(
      `Fechamento cego registrado com valor contado de ${formatBRL(closingCents)}. A auditoria está disponível no painel do dono.`
    );
    await load();
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <h2 className="text-2xl font-black text-white">Caixa — Abertura, Sangria e Fechamento Cego</h2>

      {lastCloseMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          <ShieldCheck className="h-5 w-5" /> {lastCloseMsg}
        </div>
      )}

      {!cash?.open ? (
        <div className="max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          <h3 className="text-base font-bold text-white">Abrir Turno de Caixa</h3>
          <p className="mt-1 text-xs text-zinc-400">Informe o valor em dinheiro disponível na gaveta:</p>
          <input
            value={openingReais}
            onChange={(e) => setOpeningReais(e.target.value)}
            className="mt-3 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-lg font-black text-white"
          />
          <button
            onClick={openCash}
            className="mt-4 w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-500"
          >
            Abrir Caixa
          </button>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {/* Sangria / Suprimento */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-5">
            <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
              Sangria & Suprimento
            </h3>
            <p className="mt-1 text-xs text-zinc-500">
              Aberto por {cash.register?.openedBy.name} · Troco inicial{' '}
              {formatBRL(cash.register?.openingCents ?? 0)}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                onClick={() => setMovType('WITHDRAWAL')}
                className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold ${
                  movType === 'WITHDRAWAL'
                    ? 'border-red-500 bg-red-500/20 text-red-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                }`}
              >
                <ArrowUpCircle className="h-4 w-4" /> Sangria (Retirada)
              </button>
              <button
                onClick={() => setMovType('SUPPLY')}
                className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold ${
                  movType === 'SUPPLY'
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                }`}
              >
                <ArrowDownCircle className="h-4 w-4" /> Suprimento (Entrada)
              </button>
            </div>

            <input
              value={movAmount}
              onChange={(e) => setMovAmount(e.target.value)}
              placeholder="Valor em R$ (ex.: 50,00)"
              className="mt-3 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
            <input
              value={movReason}
              onChange={(e) => setMovReason(e.target.value)}
              placeholder="Justificativa obrigatória (ex.: pagamento motoboy)"
              className="mt-2 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
            <button
              onClick={addMovement}
              className="mt-3 w-full rounded-xl bg-orange-600 py-2.5 text-xs font-bold text-white hover:bg-orange-500"
            >
              Registrar Movimentação
            </button>

            <div className="mt-4 space-y-1.5">
              {cash.register?.movements.map((m) => (
                <div
                  key={m.id}
                  className="flex justify-between rounded-lg bg-zinc-950 px-3 py-2 text-xs"
                >
                  <span className="text-zinc-300">
                    <strong>{m.type === 'WITHDRAWAL' ? 'Sangria' : 'Suprimento'}:</strong> {m.reason}
                  </span>
                  <span
                    className={
                      m.type === 'WITHDRAWAL' ? 'font-bold text-red-400' : 'font-bold text-emerald-400'
                    }
                  >
                    {m.type === 'WITHDRAWAL' ? '-' : '+'}
                    {formatBRL(m.amountCents)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Fechamento Cego */}
          <div className="rounded-2xl border border-amber-500/30 bg-zinc-900/80 p-5">
            <div className="flex items-center gap-2 text-amber-400">
              <Lock className="h-4 w-4" />
              <h3 className="text-sm font-bold uppercase tracking-wider">Fechamento Cego</h3>
            </div>
            <p className="mt-2 text-xs text-zinc-400">
              Conte o dinheiro físico da gaveta e digite abaixo. O valor esperado pelo sistema
              permanece oculto e será auditado automaticamente no servidor.
            </p>

            <input
              value={closingReais}
              onChange={(e) => setClosingReais(e.target.value)}
              placeholder="Total contado na gaveta (R$)"
              className="mt-4 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-lg font-black text-white"
            />
            <textarea
              value={closingNotes}
              onChange={(e) => setClosingNotes(e.target.value)}
              placeholder="Observações do turno (opcional)"
              rows={3}
              className="mt-2 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <button
              disabled={!closingReais.trim()}
              onClick={closeBlind}
              className="mt-4 w-full rounded-xl bg-red-600 py-3 text-sm font-black text-white hover:bg-red-500 disabled:opacity-40"
            >
              Confirmar Fechamento Cego
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
