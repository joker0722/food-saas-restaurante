'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatBRL, type PaymentMethod } from '@food-saas/shared';
import {
  ArrowRightLeft,
  BellRing,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Plus,
  Printer,
  QrCode,
  Receipt,
  Trash2,
  Truck,
  Users,
  Utensils,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface TableRow {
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

interface CourierSettlementRow {
  courierId: string;
  name: string;
  vehicle: string | null;
  deliveriesCount: number;
  dailyPayoutCents: number;
  routesPayoutCents: number;
  totalPayoutCents: number;
  collectedDeliveryFeesCents: number;
  netDeliveryBalanceCents: number;
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  PIX: 'Pix',
  CREDIT_CARD: 'Cartão Crédito',
  DEBIT_CARD: 'Cartão Débito',
  CASH: 'Dinheiro',
};

interface SalonQrInfo {
  salonUrl: string;
  qrCodeDataUrl: string;
  tenantName: string;
}

export function TablesAndCouriersTab() {
  const [tables, setTables] = useState<TableRow[]>([]);
  const [couriers, setCouriers] = useState<CourierSettlementRow[]>([]);
  const [salonQr, setSalonQr] = useState<SalonQrInfo | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [transferTargetId, setTransferTargetId] = useState<string>('');
  const [splitPeople, setSplitPeople] = useState(2);
  const [closeMethod, setCloseMethod] = useState<PaymentMethod>('PIX');
  const [splitPayments, setSplitPayments] = useState<Array<{ method: PaymentMethod; amountCents: number }>>([]);
  const [splitInputReais, setSplitInputReais] = useState('');
  const [cashReceivedReais, setCashReceivedReais] = useState('');
  const [newTableCode, setNewTableCode] = useState('');
  const [newTableSeats, setNewTableSeats] = useState(4);
  const [settlementDays, setSettlementDays] = useState(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [tbl, cour, sqr] = await Promise.all([
      apiFetch<TableRow[]>('/api/v1/tables', { auth: true }),
      apiFetch<CourierSettlementRow[]>(`/api/v1/couriers/settlement?days=${settlementDays}`, {
        auth: true,
      }),
      apiFetch<SalonQrInfo>('/api/v1/tables/salon-qr', { auth: true }).catch(() => null),
    ]);
    setTables(tbl);
    setCouriers(cour);
    if (sqr) setSalonQr(sqr);
    setSelectedTableId((prev) => prev || tbl[0]?.id || '');
  }, [settlementDays]);

  useEffect(() => {
    load().catch(console.error);
    const timer = setInterval(() => load().catch(() => undefined), 8000);
    return () => clearInterval(timer);
  }, [load]);

  const selectedTable = tables.find((t) => t.id === selectedTableId) ?? null;

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const createTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTableCode.trim()) return;
    try {
      const created = await apiFetch<{ id: string; code: string }>('/api/v1/tables', {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ code: newTableCode.trim(), seats: newTableSeats }),
      });
      setNewTableCode('');
      await load();
      setSelectedTableId(created.id);
      flash(`Mesa ${created.code} criada com QR Code exclusivo gerado automaticamente!`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao criar mesa');
    }
  };

  const requestBill = async () => {
    if (!selectedTable) return;
    try {
      await apiFetch(`/api/v1/tables/${selectedTable.id}/request-bill`, {
        method: 'POST',
        auth: true,
        body: JSON.stringify({}),
      });
      await load();
      flash(`Pré-conta solicitada para ${selectedTable.code}!`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao solicitar conta');
    }
  };

  const transferTable = async () => {
    if (!selectedTable || !transferTargetId) return;
    await apiFetch(`/api/v1/tables/${selectedTable.id}/transfer`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ targetTableId: transferTargetId }),
    });
    setSelectedTableId(transferTargetId);
    setTransferTargetId('');
    await load();
    flash('Mesa transferida com sucesso!');
  };

  const addSplitPayment = () => {
    const cents = Math.round(Number(splitInputReais.replace(',', '.')) * 100);
    if (!Number.isFinite(cents) || cents <= 0) return;
    setSplitPayments((prev) => [...prev, { method: closeMethod, amountCents: cents }]);
    setSplitInputReais('');
  };

  const closeBill = async (directMethod?: PaymentMethod) => {
    if (!selectedTable || selectedTable.balanceDueCents <= 0) return;
    const methodToUse = directMethod ?? closeMethod;
    const paymentsPayload =
      !directMethod && splitPayments.length > 0
        ? splitPayments
        : [{ method: methodToUse, amountCents: selectedTable.balanceDueCents }];

    const sum = paymentsPayload.reduce((s, p) => s + p.amountCents, 0);
    if (sum < selectedTable.balanceDueCents) {
      alert(
        `Soma dos pagamentos (${formatBRL(sum)}) é menor que o saldo da mesa (${formatBRL(
          selectedTable.balanceDueCents
        )}).`
      );
      return;
    }

    try {
      await apiFetch(`/api/v1/tables/${selectedTable.id}/close-bill`, {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ payments: paymentsPayload }),
      });
      setSplitPayments([]);
      setCashReceivedReais('');
      await load();
      flash(`Conta da ${selectedTable.code} paga (${METHOD_LABELS[methodToUse]}) e mesa liberada!`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao fechar conta da mesa');
    }
  };

  const printQrStand = (table: TableRow) => {
    const win = window.open('', '_blank', 'width=420,height=580');
    if (!win) return;
    win.document.write(`<!doctype html>
      <html><head><title>QR Code ${table.code}</title>
      <style>
        body{font-family:Arial,sans-serif;text-align:center;padding:24px;color:#111}
        .card{border:3px solid #111;border-radius:18px;padding:24px;max-width:300px;margin:0 auto}
        h1{margin:0;font-size:28px;letter-spacing:1px}
        p{font-size:13px;color:#444;margin:8px 0 16px}
        img{width:220px;height:220px}
        .foot{margin-top:12px;font-size:11px;color:#666}
      </style></head>
      <body>
        <div class="card">
          <h1>${table.code}</h1>
          <p>Aponte a câmera do celular para fazer pedidos, ver a notinha da conta e pagar sem precisar de login!</p>
          <img src="${table.qrCodeDataUrl}" alt="QR ${table.code}" />
          <div class="foot">Cardápio Digital · Pedido na Mesa</div>
        </div>
        <script>window.onload=function(){window.print();}</script>
      </body></html>`);
    win.document.close();
  };

  const printReceipt80mm = (text: string) => {
    const win = window.open('', '_blank', 'width=360,height=600');
    if (!win) return;
    const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    win.document.write(
      `<!doctype html><html><head><style>@page{size:80mm auto;margin:0}body{margin:0;padding:8mm;font-family:'Courier New',monospace;font-size:12px;white-space:pre-wrap;color:#000}</style></head><body>${esc}<script>window.onload=function(){window.print();}</script></body></html>`
    );
    win.document.close();
  };

  const cashReceivedCents = Math.round((Number(cashReceivedReais.replace(',', '.')) || 0) * 100);
  const cashChangeCents =
    selectedTable && closeMethod === 'CASH' && cashReceivedCents > selectedTable.balanceDueCents
      ? cashReceivedCents - selectedTable.balanceDueCents
      : 0;

  const printSalonQrStand = () => {
    if (!salonQr) return;
    const win = window.open('', '_blank', 'width=440,height=600');
    if (!win) return;
    const safeName = salonQr.tenantName.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    win.document.write(`<!doctype html>
      <html><head><title>QR Único do Salão — ${safeName}</title>
      <style>
        body{font-family:Arial,sans-serif;text-align:center;padding:24px;color:#111}
        .card{border:3px solid #111;border-radius:20px;padding:26px;max-width:320px;margin:0 auto}
        h1{margin:0;font-size:24px;letter-spacing:0.5px}
        h2{margin:6px 0 0;font-size:15px;color:#ea580c}
        p{font-size:13px;color:#444;margin:10px 0 18px}
        img{width:230px;height:230px}
        .foot{margin-top:14px;font-size:11px;color:#666}
      </style></head>
      <body>
        <div class="card">
          <h1>${safeName}</h1>
          <h2>CARDÁPIO DO SALÃO (SEM LOGIN)</h2>
          <p>Aponte a câmera do celular, escolha seus itens e informe o número da sua mesa na hora de finalizar o pedido!</p>
          <img src="${salonQr.qrCodeDataUrl}" alt="QR Code Salão" />
          <div class="foot">Não precisa baixar nada nem fazer login</div>
        </div>
        <script>window.onload=function(){window.print();}</script>
      </body></html>`);
    win.document.close();
  };

  return (
    <div className="space-y-8">
      {notice && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs font-bold text-emerald-200">
          {notice}
        </div>
      )}

      {/* QR CODE ÚNICO DO SALÃO (Sem precisar de plaquinha numerada por mesa) */}
      {salonQr && (
        <div className="flex flex-col items-center gap-4 rounded-2xl border-2 border-orange-500/40 bg-gradient-to-r from-orange-950/40 via-zinc-900 to-zinc-900 p-4 text-center sm:flex-row sm:p-5 sm:text-left">
          <img
            src={salonQr.qrCodeDataUrl}
            alt="QR Code Único do Salão"
            className="h-28 w-28 shrink-0 rounded-2xl bg-white p-2 shadow-lg"
          />
          <div className="min-w-0 flex-1 space-y-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/20 px-2.5 py-0.5 text-[10px] font-black uppercase text-orange-300">
              <QrCode className="h-3 w-3" /> QR Code Único do Salão · Sem Plaquinha Numerada
            </span>
            <h2 className="text-base font-black text-white">
              Cardápio de Mesa sem Login (Cliente digita a mesa ao finalizar)
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Não quer fazer uma plaquinha numerada diferente para cada mesa? Imprima este{' '}
              <strong>QR Code único</strong> para todo o salão: o cliente escaneia sem login,
              escolhe o pedido e informa o <strong>número da mesa</strong> ao clicar em Finalizar!
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-1 sm:justify-start">
              <button
                type="button"
                onClick={printSalonQrStand}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-3.5 py-2 text-xs font-black text-white hover:bg-orange-500"
              >
                <Printer className="h-3.5 w-3.5" /> Imprimir QR do Salão
              </button>
              <a
                href={salonQr.qrCodeDataUrl}
                download="QR-Salao-Sem-Numero.png"
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200 hover:border-orange-500"
              >
                <Download className="h-3.5 w-3.5" /> Baixar PNG
              </a>
              <button
                type="button"
                onClick={() => {
                  const fullUrl =
                    typeof window !== 'undefined'
                      ? `${window.location.origin}${new URL(salonQr.salonUrl).pathname}`
                      : salonQr.salonUrl;
                  navigator.clipboard.writeText(fullUrl);
                  setCopiedId('salon-qr');
                  setTimeout(() => setCopiedId(null), 2000);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200"
              >
                {copiedId === 'salon-qr' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                Copiar Link
              </button>
              <a
                href={new URL(salonQr.salonUrl).pathname}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-bold text-sky-300 hover:bg-sky-500/20"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Testar Tela
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Mapa Visual de Mesas, QR Codes Automáticos & Pagamento */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="min-w-0 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 sm:p-5 lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
                <Utensils className="h-4 w-4 text-orange-400" /> Mapa de Mesas & QR Codes
              </h2>
              <p className="text-[11px] text-zinc-400">
                Cada mesa criada gera automaticamente seu QR Code exclusivo (cliente não precisa de login).
              </p>
            </div>
            <form onSubmit={createTable} className="flex items-center gap-1.5">
              <input
                value={newTableCode}
                onChange={(e) => setNewTableCode(e.target.value)}
                placeholder="Ex.: MESA 05"
                className="w-28 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="number"
                min={1}
                max={20}
                value={newTableSeats}
                onChange={(e) => setNewTableSeats(Number(e.target.value) || 4)}
                title="Lugares"
                className="w-14 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white"
              />
              <button className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-orange-500">
                <Plus className="h-3.5 w-3.5" /> Gerar Mesa + QR
              </button>
            </form>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tables.map((t) => {
              const isBillRequested = t.status === 'BILL_REQUESTED';
              const occupied = t.status !== 'FREE';
              const active = selectedTableId === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => {
                    setSelectedTableId(t.id);
                    setSplitPayments([]);
                    setCashReceivedReais('');
                  }}
                  className={`rounded-2xl border p-4 text-left transition ${
                    active
                      ? 'border-orange-500 ring-1 ring-orange-500'
                      : isBillRequested
                        ? 'animate-pulse border-red-500 bg-red-500/15'
                        : occupied
                          ? 'border-amber-500/40 bg-amber-500/10'
                          : 'border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-base font-black text-white">{t.code}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-black ${
                        isBillRequested
                          ? 'bg-red-500 text-white'
                          : occupied
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {isBillRequested ? 'PEDIU CONTA' : occupied ? 'OCUPADA' : 'LIVRE'}
                    </span>
                  </div>
                  <p className="mt-1 flex items-center gap-1 text-[11px] text-zinc-400">
                    <Users className="h-3 w-3" /> {t.seats} lugares · <QrCode className="h-3 w-3 text-orange-400" /> QR ativo
                  </p>
                  <p className="mt-3 text-sm font-black text-emerald-400">
                    {occupied ? formatBRL(t.balanceDueCents) : 'Disponível'}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Painel Direito: QR Code da Mesa + Notinha da Conta + Pagar no Celular/PC */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5 lg:col-span-5">
          {selectedTable ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div>
                  <h3 className="text-lg font-black text-white">{selectedTable.code}</h3>
                  <p className="text-[11px] text-zinc-400">
                    {selectedTable.status === 'BILL_REQUESTED'
                      ? 'Cliente pediu a conta — pronto para receber!'
                      : selectedTable.status === 'FREE'
                        ? 'Mesa livre · QR Code pronto para uso'
                        : `${selectedTable.openOrdersCount} pedido(s) em aberto`}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] uppercase text-zinc-500">Total na Conta</p>
                  <span className="text-xl font-black text-emerald-400">
                    {formatBRL(selectedTable.balanceDueCents)}
                  </span>
                </div>
              </div>

              {/* BLOCO DO QR CODE EXCLUSIVO DA MESA */}
              <div className="flex flex-col items-center gap-3.5 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-3.5 text-center sm:flex-row sm:text-left">
                <img
                  src={selectedTable.qrCodeDataUrl}
                  alt={`QR Code ${selectedTable.code}`}
                  className="h-28 w-28 shrink-0 rounded-xl bg-white p-1.5 sm:h-24 sm:w-24"
                />
                <div className="min-w-0 flex-1 space-y-2 text-xs">
                  <p className="font-black text-white">QR Code da {selectedTable.code}</p>
                  <p className="text-[11px] text-zinc-400">
                    Cliente escaneia, faz pedidos e chama o garçom direto <strong>sem login</strong>.
                  </p>
                  <div className="flex flex-wrap justify-center gap-1.5 sm:justify-start">
                    <button
                      onClick={() => printQrStand(selectedTable)}
                      className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-orange-500"
                    >
                      <Printer className="h-3 w-3" /> Imprimir Placa
                    </button>
                    <a
                      href={selectedTable.qrCodeDataUrl}
                      download={`QR-${selectedTable.code.replace(/\s+/g, '-')}.png`}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] font-bold text-zinc-200 hover:border-orange-500"
                    >
                      <Download className="h-3 w-3" /> PNG
                    </a>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(selectedTable.qrUrl);
                        setCopiedId(selectedTable.id);
                        setTimeout(() => setCopiedId(null), 2000);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2 py-1 text-[11px] font-bold text-zinc-300"
                    >
                      {copiedId === selectedTable.id ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      Link
                    </button>
                    <a
                      href={selectedTable.qrUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 px-2 py-1 text-[11px] font-bold text-sky-300"
                    >
                      <ExternalLink className="h-3 w-3" /> Abrir
                    </a>
                  </div>
                </div>
              </div>

              {selectedTable.items.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-800 p-5 text-center text-xs text-zinc-500">
                  Mesa livre. Quando o cliente escanear o QR Code ou você lançar no PDV, a notinha
                  aparecerá aqui automaticamente.
                </p>
              ) : (
                <>
                  {/* NOTINHA DA CONTA (ESTILO CUPOM) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-black uppercase text-amber-300">
                        <Receipt className="h-3.5 w-3.5" /> Notinha da Conta
                      </span>
                      <div className="flex gap-1.5">
                        {selectedTable.status !== 'BILL_REQUESTED' && (
                          <button
                            onClick={requestBill}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-300"
                          >
                            <BellRing className="h-3 w-3" /> Marcar Conta Pedida
                          </button>
                        )}
                        {selectedTable.receiptText && (
                          <button
                            onClick={() => printReceipt80mm(selectedTable.receiptText!)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2 py-1 text-[10px] font-bold text-zinc-200 hover:border-orange-500"
                          >
                            <Printer className="h-3 w-3" /> Imprimir Notinha
                          </button>
                        )}
                      </div>
                    </div>

                    <pre className="max-h-48 overflow-y-auto rounded-xl bg-amber-50 p-3.5 font-mono text-[11px] leading-relaxed text-zinc-900">
                      {selectedTable.receiptText}
                    </pre>
                  </div>

                  {/* Divisão por Pessoa */}
                  <div className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-xs">
                    <span className="text-zinc-400">Dividir conta por pessoas:</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={splitPeople}
                        onChange={(e) => setSplitPeople(Math.max(1, Number(e.target.value) || 1))}
                        className="w-14 rounded bg-zinc-900 px-2 py-1 text-center font-bold text-white"
                      />
                      <span className="font-black text-amber-300">
                        {formatBRL(Math.ceil(selectedTable.balanceDueCents / splitPeople))}/pessoa
                      </span>
                    </div>
                  </div>

                  {/* Pagamento (1 Clique ou Dividido + Troco) */}
                  <div className="space-y-2.5 rounded-xl border border-emerald-500/30 bg-zinc-950/80 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-black text-white">Receber em 1 Clique</p>
                      <span className="text-[10px] text-zinc-400">Quita e libera a mesa na hora</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {(['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setCloseMethod(m);
                            if (splitPayments.length === 0 && m !== 'CASH') {
                              void closeBill(m);
                            }
                          }}
                          className={`rounded-lg border py-2 text-[11px] font-bold transition ${
                            closeMethod === m
                              ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-emerald-500/60 hover:text-white'
                          }`}
                        >
                          {METHOD_LABELS[m]}
                        </button>
                      ))}
                    </div>

                    {closeMethod === 'CASH' && (
                      <div className="space-y-1.5 text-xs">
                        <div className="flex flex-wrap gap-1">
                          {[
                            { label: 'Exato', val: (selectedTable.balanceDueCents / 100).toFixed(2).replace('.', ',') },
                            { label: 'R$ 50', val: '50' },
                            { label: 'R$ 100', val: '100' },
                            { label: 'R$ 200', val: '200' },
                          ].map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              onClick={() => setCashReceivedReais(p.val)}
                              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-bold text-zinc-300 hover:border-amber-400 hover:text-white"
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <input
                            value={cashReceivedReais}
                            onChange={(e) => setCashReceivedReais(e.target.value)}
                            placeholder="Valor recebido em dinheiro (ex.: 100)"
                            className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-white"
                          />
                          {cashChangeCents > 0 && (
                            <span className="font-black text-amber-300">
                              Troco: {formatBRL(cashChangeCents)}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Pagamento dividido opcional */}
                    <div className="flex gap-1.5">
                      <input
                        value={splitInputReais}
                        onChange={(e) => setSplitInputReais(e.target.value)}
                        placeholder="Dividir? Valor parcial (R$)"
                        className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={addSplitPayment}
                        className="rounded-lg bg-zinc-800 px-2.5 py-1.5 text-[11px] font-bold text-zinc-200 hover:bg-zinc-700"
                      >
                        + Parte
                      </button>
                    </div>

                    {splitPayments.length > 0 && (
                      <div className="space-y-1 text-[11px]">
                        {splitPayments.map((sp, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between rounded bg-zinc-900 px-2 py-1"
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
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      onClick={() => void closeBill()}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-black text-white hover:bg-emerald-500"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Confirmar Pagamento (
                      {formatBRL(selectedTable.balanceDueCents)}) & Liberar Mesa
                    </button>
                  </div>

                  {/* Transferir Mesa */}
                  <div className="flex gap-2">
                    <select
                      value={transferTargetId}
                      onChange={(e) => setTransferTargetId(e.target.value)}
                      className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                    >
                      <option value="">Transferir para outra mesa...</option>
                      {tables
                        .filter((t) => t.id !== selectedTable.id)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.code} ({t.status === 'FREE' ? 'Livre' : 'Ocupada'})
                          </option>
                        ))}
                    </select>
                    <button
                      disabled={!transferTargetId}
                      onClick={transferTable}
                      className="inline-flex items-center gap-1 rounded-xl bg-zinc-800 px-3 py-2 text-xs font-bold text-white hover:bg-orange-600 disabled:opacity-40"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" /> Transferir
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <p className="py-12 text-center text-xs text-zinc-500">
              Clique em uma mesa ao lado para ver o QR Code, a notinha e receber o pagamento.
            </p>
          )}
        </div>
      </div>

      {/* Fechamento Financeiro de Motoboys */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
            <Truck className="h-4 w-4 text-sky-400" /> Fechamento de Motoboys (Diária + Taxas por Rota)
          </h2>
          <div className="flex gap-1">
            {[1, 7, 30].map((d) => (
              <button
                key={d}
                onClick={() => setSettlementDays(d)}
                className={`rounded-lg px-3 py-1 text-xs font-bold ${
                  settlementDays === d ? 'bg-sky-600 text-white' : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {d === 1 ? 'Hoje' : `${d} dias`}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-800 text-zinc-400">
              <tr>
                <th className="py-2">Entregador</th>
                <th className="py-2">Entregas</th>
                <th className="py-2">Diária</th>
                <th className="py-2">Rotas</th>
                <th className="py-2">Total a Pagar</th>
                <th className="py-2">Taxas Cobradas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {couriers.map((c) => (
                <tr key={c.courierId}>
                  <td className="py-3 font-bold text-white">
                    {c.name} <span className="text-zinc-500">({c.vehicle ?? 'Moto'})</span>
                  </td>
                  <td className="py-3 font-bold">{c.deliveriesCount}</td>
                  <td className="py-3">{formatBRL(c.dailyPayoutCents)}</td>
                  <td className="py-3">{formatBRL(c.routesPayoutCents)}</td>
                  <td className="py-3 font-black text-amber-300">{formatBRL(c.totalPayoutCents)}</td>
                  <td className="py-3 text-emerald-400">
                    {formatBRL(c.collectedDeliveryFeesCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
