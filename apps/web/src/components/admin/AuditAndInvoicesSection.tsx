'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatBRL } from '@food-saas/shared';
import { CheckCircle2, FileText, QrCode, ShieldAlert } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface AuditRow {
  id: string;
  userName: string;
  userRole: string;
  action: string;
  entityType: string;
  detailsJson: Record<string, unknown> | null;
  createdAt: string;
}

interface InvoiceRow {
  id: string;
  amountCents: number;
  status: string;
  dueDate: string;
  paidAt: string | null;
  pixCopyPaste: string | null;
}

export function AuditLogTab() {
  const [logs, setLogs] = useState<AuditRow[]>([]);

  useEffect(() => {
    apiFetch<AuditRow[]>('/api/v1/audit-logs?limit=80', { auth: true })
      .then(setLogs)
      .catch(console.error);
  }, []);

  return (
    <div className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3 [overflow-wrap:anywhere] sm:p-5">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" /> Trilha de Auditoria Antifraude (Eventos Críticos)
      </h2>

      {logs.length === 0 ? (
        <p className="py-10 text-center text-xs text-zinc-500">
          Nenhum evento crítico registrado ainda (sangrias, descontos com PIN, cancelamentos,
          alterações de custo ou demissões aparecem aqui automaticamente).
        </p>
      ) : (
        <div className="space-y-2">
          {logs.map((l) => (
            <article
              key={l.id}
              className="min-w-0 space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-sm sm:px-4"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 max-w-full rounded-md bg-amber-500/15 px-2 py-1 text-xs font-bold text-amber-300">
                  {l.action}
                </span>
                <time dateTime={l.createdAt} className="text-xs tabular-nums text-zinc-400">
                  {new Date(l.createdAt).toLocaleString('pt-BR')}
                </time>
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="min-w-0 font-bold text-white">{l.userName}</span>
                <span className="min-w-0 text-xs text-zinc-400">({l.userRole})</span>
              </div>
              {l.detailsJson && (
                <dl className="space-y-2 border-t border-zinc-800 pt-2 text-xs leading-5">
                  {Object.entries(l.detailsJson).map(([field, value]) => (
                    <div key={field} className="grid min-w-0 grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
                      <dt className="font-medium text-zinc-400">{field}</dt>
                      <dd className="min-w-0 whitespace-pre-wrap font-mono text-zinc-200">
                        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function SaasInvoicesPanel({ onPaid }: { onPaid: () => Promise<void> }) {
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [generating, setGenerating] = useState(false);

  const load = useCallback(async () => {
    const rows = await apiFetch<InvoiceRow[]>('/api/v1/saas/invoices', { auth: true }).catch(
      () => []
    );
    setInvoices(rows);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const generateInvoice = async () => {
    setGenerating(true);
    try {
      await apiFetch('/api/v1/saas/invoices/generate', { method: 'POST', auth: true });
      await load();
    } finally {
      setGenerating(false);
    }
  };

  const simulatePaid = async (id: string) => {
    await apiFetch(`/api/v1/dev/saas/invoices/${id}/simulate-paid`, {
      method: 'POST',
      auth: true,
    });
    await load();
    await onPaid();
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-zinc-400">
          <FileText className="h-4 w-4 text-orange-400" /> Faturas Pix da Assinatura SaaS
        </h2>
        <button
          disabled={generating}
          onClick={generateInvoice}
          className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-3 py-2 text-xs font-bold text-white hover:bg-orange-500 disabled:opacity-50"
        >
          <QrCode className="h-3.5 w-3.5" /> {generating ? 'Gerando...' : 'Gerar Fatura Pix'}
        </button>
      </div>

      {invoices.length === 0 ? (
        <p className="py-4 text-center text-xs text-zinc-500">
          Nenhuma fatura gerada ainda. Clique em &ldquo;Gerar Fatura Pix&rdquo; para testar o fluxo de cobrança
          recorrente.
        </p>
      ) : (
        <div className="space-y-2">
          {invoices.map((inv) => (
            <div
              key={inv.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-3 text-xs"
            >
              <div>
                <p className="font-bold text-white">
                  {formatBRL(inv.amountCents)} ·{' '}
                  <span
                    className={
                      inv.status === 'PAID' ? 'text-emerald-400' : 'text-amber-300'
                    }
                  >
                    {inv.status}
                  </span>
                </p>
                <p className="text-[11px] text-zinc-500">
                  Vencimento: {new Date(inv.dueDate).toLocaleDateString('pt-BR')}
                </p>
              </div>
              {inv.status === 'PENDING' && (
                <button
                  onClick={() => simulatePaid(inv.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-500"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Simular Pagamento Pix
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
