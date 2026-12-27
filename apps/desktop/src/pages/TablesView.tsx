import { useCallback, useEffect, useState } from 'react';
import { formatBRL, type PaymentMethod } from '@food-saas/shared';
import {
  BellRing,
  CheckCircle2,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Trash2,
  Users,
  Utensils,
} from 'lucide-react';
import { API_URL, apiRequest, playNewOrderChime, printOrPreviewReceipt } from '../lib/api';

interface DesktopTableRow {
  id: string;
  code: string;
  seats: number;
  qrToken: string;
  qrUrl: string;
  qrCodeDataUrl: string;
  status: 'FREE' | 'OCCUPIED' | 'BILL_REQUESTED' | 'AWAITING_CLOSE';
  billRequestedAt: string | null;
  openOrdersCount: number;
  openTotalCents: number;
  paidCents: number;
  balanceDueCents: number;
  openedAt: string | null;
  receiptText: string | null;
  items: Array<{
    id: string;
    orderNumber: number;
    productName: string;
    quantity: number;
    unitPriceCents: number;
    notes: string | null;
    modifiers: Array<{ name: string; priceCents: number; type: string }>;
  }>;
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  PIX: 'Pix',
  CREDIT_CARD: 'Crédito',
  DEBIT_CARD: 'Débito',
  CASH: 'Dinheiro',
};

export function TablesView({
  tenantName,
  onReceiptPreview,
  onBillRequestCountChange,
}: {
  tenantName: string;
  onReceiptPreview: (text: string) => void;
  onBillRequestCountChange?: (count: number) => void;
}) {
  const [tables, setTables] = useState<DesktopTableRow[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [method, setMethod] = useState<PaymentMethod>('PIX');
  const [splitPayments, setSplitPayments] = useState<
    Array<{ method: PaymentMethod; amountCents: number }>
  >([]);
  const [splitInput, setSplitInput] = useState('');
  const [cashGivenReais, setCashGivenReais] = useState('');
  const [splitPeople, setSplitPeople] = useState(1);
  const [showQrModal, setShowQrModal] = useState(false);
  const [newTableCode, setNewTableCode] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadTables = useCallback(async () => {
    const list = await apiRequest<DesktopTableRow[]>('/api/v1/tables');
    setTables(list);
    setSelectedId((prev) => prev || list.find((t) => t.status === 'BILL_REQUESTED')?.id || list[0]?.id || '');
    const billReqCount = list.filter((t) => t.status === 'BILL_REQUESTED').length;
    onBillRequestCountChange?.(billReqCount);
  }, [onBillRequestCountChange]);

  useEffect(() => {
    loadTables().catch(console.error);

    let es: EventSource | null = null;
    let cancelled = false;
    apiRequest<{ ticket: string }>('/api/v1/auth/sse-ticket', { method: 'POST' })
      .then(({ ticket }) => {
        if (cancelled) return;
        const baseUrl = localStorage.getItem('desktop_api_url') ?? API_URL;
        es = new EventSource(`${baseUrl}/api/v1/realtime/stream?ticket=${encodeURIComponent(ticket)}`);
        es.addEventListener('table.bill_requested', () => {
          playNewOrderChime();
          loadTables().catch(console.error);
        });
        es.addEventListener('table.closed', () => loadTables().catch(console.error));
        es.addEventListener('order.created', () => loadTables().catch(console.error));
        es.addEventListener('order.updated', () => loadTables().catch(console.error));
      })
      .catch(console.error);

    const poll = setInterval(() => loadTables().catch(() => undefined), 10_000);
    return () => {
      cancelled = true;
      es?.close();
      clearInterval(poll);
    };
  }, [loadTables]);

  const selected = tables.find((t) => t.id === selectedId) ?? null;

  const flash = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTableCode.trim()) return;
    try {
      const created = await apiRequest<{ id: string; code: string }>('/api/v1/tables', {
        method: 'POST',
        body: JSON.stringify({ code: newTableCode.trim(), seats: 4 }),
      });
      setNewTableCode('');
      await loadTables();
      setSelectedId(created.id);
      setShowQrModal(true);
      flash(`Mesa ${created.code} criada com QR Code gerado!`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao criar mesa');
    }
  };

  const handlePrintTableBill = async () => {
    if (!selected || selected.items.length === 0) return;
    try {
      const res = await printOrPreviewReceipt({
        type: 'CUSTOMER',
        tenantName,
        orderNumber: selected.items[0]?.orderNumber ?? 0,
        channel: 'TABLE',
        tableCode: selected.code,
        customerName: `Conta ${selected.code}`,
        createdAt: new Date().toISOString(),
        items: selected.items.map((it) => ({
          quantity: it.quantity,
          name: it.productName,
          unitPriceCents: it.unitPriceCents,
          modifiers: it.modifiers.map((m) => ({
            name: m.name,
            type: m.type as 'EXTRA' | 'REMOVAL' | 'REQUIRED_SINGLE',
            priceCents: m.priceCents,
          })),
          notes: it.notes,
        })),
        subtotalCents: selected.openTotalCents,
        deliveryFeeCents: 0,
        discountCents: 0,
        totalCents: selected.balanceDueCents,
        payments: [],
        notes: 'NOTINHA DE CONFERENCIA - MESA',
      });
      onReceiptPreview(res.previewText);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao imprimir notinha');
    }
  };

  const addSplitPart = () => {
    const cents = Math.round(Number(splitInput.replace(',', '.')) * 100);
    if (!Number.isFinite(cents) || cents <= 0) return;
    setSplitPayments((prev) => [...prev, { method, amountCents: cents }]);
    setSplitInput('');
  };

  const handlePayAndCloseTable = async (directMethod?: PaymentMethod) => {
    if (!selected || selected.balanceDueCents <= 0) return;
    const methodToUse = directMethod ?? method;
    const paymentsPayload =
      !directMethod && splitPayments.length > 0
        ? splitPayments
        : [{ method: methodToUse, amountCents: selected.balanceDueCents }];

    const sum = paymentsPayload.reduce((s, p) => s + p.amountCents, 0);
    if (sum < selected.balanceDueCents) {
      alert(
        `Faltam ${formatBRL(selected.balanceDueCents - sum)} para completar o valor da conta.`
      );
      return;
    }

    try {
      await apiRequest(`/api/v1/tables/${selected.id}/close-bill`, {
        method: 'POST',
        body: JSON.stringify({ payments: paymentsPayload }),
      });
      setSplitPayments([]);
      setCashGivenReais('');
      await loadTables();
      flash(`Pagamento recebido (${METHOD_LABELS[methodToUse]})! ${selected.code} quitada e liberada.`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao receber pagamento da mesa');
    }
  };

  const cashGivenCents = Math.round((Number(cashGivenReais.replace(',', '.')) || 0) * 100);
  const changeCents =
    selected && method === 'CASH' && cashGivenCents > selected.balanceDueCents
      ? cashGivenCents - selected.balanceDueCents
      : 0;

  return (
    <div className="grid h-full grid-cols-12 overflow-hidden">
      {/* COLUNA ESQUERDA: MAPA DE MESAS EM TEMPO REAL */}
      <div className="col-span-7 flex flex-col overflow-hidden border-r border-zinc-800 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-black text-white">
              <Utensils className="h-5 w-5 text-orange-400" /> Mesas & Fechamento de Conta
            </h2>
            <p className="text-xs text-zinc-400">
              Clique na mesa para ver a notinha da conta, imprimir e receber o pagamento.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <form onSubmit={handleCreateTable} className="flex gap-1.5">
              <input
                value={newTableCode}
                onChange={(e) => setNewTableCode(e.target.value)}
                placeholder="Ex.: MESA 06"
                className="w-28 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-white"
              />
              <button className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-orange-500">
                <Plus className="h-3.5 w-3.5" /> Mesa + QR
              </button>
            </form>
            <button
              onClick={() => loadTables()}
              className="rounded-lg border border-zinc-800 p-2 text-zinc-400 hover:text-white"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {feedback && (
          <div className="mb-3 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-bold text-emerald-200">
            {feedback}
          </div>
        )}

        <div className="grid flex-1 auto-rows-max grid-cols-2 gap-3 overflow-y-auto pr-1 xl:grid-cols-3">
          {tables.map((t) => {
            const isBillReq = t.status === 'BILL_REQUESTED';
            const occupied = t.status !== 'FREE';
            const active = selectedId === t.id;
            return (
              <button
                key={t.id}
                onClick={() => {
                  setSelectedId(t.id);
                  setSplitPayments([]);
                  setCashGivenReais('');
                }}
                className={`rounded-2xl border p-4 text-left transition ${
                  active
                    ? 'border-orange-500 bg-orange-500/10 ring-1 ring-orange-500'
                    : isBillReq
                      ? 'animate-pulse border-red-500 bg-red-500/15'
                      : occupied
                        ? 'border-amber-500/40 bg-amber-500/10 hover:border-amber-400'
                        : 'border-emerald-500/30 bg-zinc-900/60 hover:border-emerald-400'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-lg font-black text-white">{t.code}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                      isBillReq
                        ? 'bg-red-500 text-white'
                        : occupied
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {isBillReq ? 'PEDIU CONTA!' : occupied ? 'OCUPADA' : 'LIVRE'}
                  </span>
                </div>
                <p className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-400">
                  <Users className="h-3 w-3" /> {t.seats} lug. · {t.openOrdersCount} pedido(s)
                </p>
                <p className="mt-3 text-base font-black text-emerald-400">
                  {occupied ? formatBRL(t.balanceDueCents) : 'Livre'}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* COLUNA DIREITA: NOTINHA DA CONTA + PAGAMENTO */}
      <div className="col-span-5 flex flex-col overflow-y-auto bg-zinc-900/50 p-5">
        {selected ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-xl font-black text-white">{selected.code}</h3>
                  {selected.status === 'BILL_REQUESTED' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-500 px-2.5 py-0.5 text-[10px] font-black text-white">
                      <BellRing className="h-3 w-3" /> CONTA PEDIDA
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400">
                  {selected.openOrdersCount} pedido(s) abertos na mesa
                </p>
              </div>
              <button
                onClick={() => setShowQrModal((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-bold text-zinc-200 hover:border-orange-500"
              >
                <QrCode className="h-4 w-4 text-orange-400" /> {showQrModal ? 'Ocultar QR' : 'QR da Mesa'}
              </button>
            </div>

            {showQrModal && (
              <div className="flex items-center gap-4 rounded-2xl border border-orange-500/30 bg-zinc-950 p-4">
                <img
                  src={selected.qrCodeDataUrl}
                  alt={`QR ${selected.code}`}
                  className="h-28 w-28 rounded-xl bg-white p-1.5"
                />
                <div className="space-y-1.5 text-xs">
                  <p className="font-black text-white">QR Code — {selected.code}</p>
                  <p className="text-[11px] text-zinc-400">
                    Cliente escaneia no celular e acessa a mesa sem precisar de login.
                  </p>
                  <p className="break-all font-mono text-[10px] text-orange-300">{selected.qrUrl}</p>
                </div>
              </div>
            )}

            {/* Quanto tem na conta */}
            <div className="rounded-2xl border border-emerald-500/30 bg-zinc-950 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-zinc-400">Total na Conta</span>
                <span className="text-3xl font-black text-emerald-400">
                  {formatBRL(selected.balanceDueCents)}
                </span>
              </div>
              {selected.balanceDueCents > 0 && (
                <div className="mt-3 flex items-center justify-between border-t border-zinc-800 pt-2.5 text-xs">
                  <span className="text-zinc-400">Dividir por pessoas:</span>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4].map((n) => (
                      <button
                        key={n}
                        onClick={() => setSplitPeople(n)}
                        className={`rounded px-2 py-0.5 text-xs font-black ${
                          splitPeople === n ? 'bg-orange-600 text-white' : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {n}x
                      </button>
                    ))}
                    <span className="ml-1 font-black text-amber-300">
                      {formatBRL(Math.ceil(selected.balanceDueCents / splitPeople))}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {selected.items.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
                Mesa livre sem consumo em aberto.
              </div>
            ) : (
              <>
                {/* Notinha da Conta */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-black uppercase text-amber-300">
                      <Receipt className="h-4 w-4" /> Notinha da Conta
                    </span>
                    <button
                      onClick={handlePrintTableBill}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-orange-600"
                    >
                      <Printer className="h-3.5 w-3.5" /> Imprimir Notinha
                    </button>
                  </div>
                  <pre className="max-h-52 overflow-y-auto rounded-xl bg-amber-50 p-3.5 font-mono text-[11px] leading-relaxed text-zinc-900">
                    {selected.receiptText}
                  </pre>
                </div>

                {/* Receber Pagamento (1 clique) */}
                <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-black uppercase text-zinc-300">Receber em 1 Clique</p>
                    <span className="text-[10px] text-zinc-400">Quita e libera a mesa na hora</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setMethod(m);
                          if (splitPayments.length === 0 && m !== 'CASH') {
                            void handlePayAndCloseTable(m);
                          }
                        }}
                        className={`rounded-xl border py-2 text-xs font-bold transition ${
                          method === m
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-emerald-500/60 hover:text-white'
                        }`}
                      >
                        {METHOD_LABELS[m]}
                      </button>
                    ))}
                  </div>

                  {method === 'CASH' && (
                    <div className="space-y-2 text-xs">
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: 'Exato', val: (selected.balanceDueCents / 100).toFixed(2).replace('.', ',') },
                          { label: 'R$ 50', val: '50' },
                          { label: 'R$ 100', val: '100' },
                          { label: 'R$ 200', val: '200' },
                        ].map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => setCashGivenReais(p.val)}
                            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-bold text-zinc-300 hover:border-amber-400 hover:text-white"
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <input
                          value={cashGivenReais}
                          onChange={(e) => setCashGivenReais(e.target.value)}
                          placeholder="Recebido em dinheiro (R$)"
                          className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
                        />
                        {changeCents > 0 && (
                          <span className="font-black text-amber-300">
                            Troco: {formatBRL(changeCents)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Pagamento múltiplo/dividido */}
                  <div className="flex gap-1.5">
                    <input
                      value={splitInput}
                      onChange={(e) => setSplitInput(e.target.value)}
                      placeholder="Pagamento dividido? Valor (R$)"
                      className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
                    />
                    <button
                      onClick={addSplitPart}
                      className="rounded-xl bg-zinc-800 px-3 py-2 text-xs font-bold text-zinc-200 hover:bg-zinc-700"
                    >
                      + Parte
                    </button>
                  </div>

                  {splitPayments.length > 0 && (
                    <div className="space-y-1 text-xs">
                      {splitPayments.map((sp, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between rounded-lg bg-zinc-900 px-3 py-1.5"
                        >
                          <span>
                            {METHOD_LABELS[sp.method]}: <strong>{formatBRL(sp.amountCents)}</strong>
                          </span>
                          <button
                            onClick={() =>
                              setSplitPayments((prev) => prev.filter((_, idx) => idx !== i))
                            }
                            className="text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    onClick={() => void handlePayAndCloseTable()}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3.5 text-sm font-black text-white shadow-lg shadow-emerald-600/25 hover:bg-emerald-500"
                  >
                    <CheckCircle2 className="h-5 w-5" /> Receber {formatBRL(selected.balanceDueCents)}{' '}
                    & Liberar Mesa
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="py-12 text-center text-xs text-zinc-500">
            Selecione uma mesa para ver a conta, a notinha e receber o pagamento.
          </p>
        )}
      </div>
    </div>
  );
}
