'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatBRL } from '@food-saas/shared';
import { WalletCards, ChevronDown } from 'lucide-react';
type Info = {
  key?: string;
  ref?: string;
  pin: boolean;
  rate: number;
  totalOrders: number;
  balanceCents: number;
  history: { amountCents: number; createdAt: string }[];
};
export function Wallet({
  slug,
  refresh,
  table,
  setPin,
  redeem,
  setRedeem,
  onBalance,
}: {
  slug: string;
  refresh?: unknown;
  table?: boolean;
  setPin?: (s: string) => void;
  redeem?: boolean;
  setRedeem?: (b: boolean) => void;
  onBalance?: (n: number) => void;
}) {
  const [card, set] = useState<Info>();
  const [code, update] = useState('');
  const [message, say] = useState('');
  const [rev, bump] = useState(0);
  const path = '/api/v1/public/' + encodeURIComponent(slug) + '/loyalty';
  useEffect(() => {
    let live = true;
    apiFetch<Info>(path)
      .then((c) => {
        if (live) {
          set(c);
          onBalance?.(c.balanceCents);
        }
      })
      .catch(() => {
        if (live) {
          set(undefined);
          onBalance?.(0);
        }
      });
    return () => {
      live = false;
    };
  }, [path, refresh, rev, onBalance]);
  async function recover() {
    if (
      card?.key &&
      !confirm('Guarde o código atual antes de trocar de cartão. Os saldos são separados. Continuar?')
    )
      return;
    try {
      await apiFetch(path + '/recover', {
        method: 'POST',
        body: JSON.stringify({ key: code.trim().toLowerCase() }),
      });
      update('');
      say('Cartão recuperado');
      setRedeem?.(false);
      bump((x) => x + 1);
    } catch (e) {
      say((e as Error).message);
    }
  }
  if (!card) return null;
  const field =
    'min-h-11 w-full rounded-xl bg-zinc-950 px-3 text-base text-white border border-zinc-700';
  return (
    <section className="mx-auto my-2 max-w-5xl space-y-2 px-4 text-sm">
      <details className="rounded-2xl border border-emerald-400/20 bg-emerald-400/10 px-3 text-emerald-100">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 font-bold">
          <WalletCards size={19} /> Cashback{' '}
          <span className="ml-auto">
            {card.totalOrders || card.balanceCents
              ? formatBRL(card.balanceCents)
              : card.rate + '% de volta'}
          </span>
          <ChevronDown size={16} />
        </summary>
        <div className="space-y-3 pb-4">
          <p>
            {card.totalOrders} pedidos pagos · {card.balanceCents} pontos ·{' '}
            {formatBRL(card.balanceCents)}
          </p>
          <p>
            100 pontos valem R$ 1. Você recebe {card.rate}% após o pagamento. Sem cadastro, o cartão fica
            neste navegador.
          </p>
          {card.key && (
            <>
              <p>
                Referência para o caixa <strong>{card.ref}</strong>
              </p>
              <details>
                <summary className="cursor-pointer py-2 font-bold">Ver código privado</summary>
                <p>
                  Quem tiver o código pode gastar seu saldo. Guarde antes de limpar os dados do site.
                </p>
                <code className="block break-all py-2">{card.key}</code>
                <button
                  onClick={() =>
                    navigator.clipboard
                      .writeText(card.key!)
                      .then(() => say('Copiado'))
                      .catch(() => say('Selecione e copie o código acima'))
                  }
                  className="min-h-11 font-bold"
                >
                  Copiar código
                </button>
              </details>
            </>
          )}
          {card.history.map((h, i) => (
            <div key={i} className="flex justify-between border-t border-white/10 pt-2">
              <span>{new Date(h.createdAt).toLocaleDateString('pt-BR')}</span>
              <strong>
                {h.amountCents > 0 ? '+' : ''}
                {formatBRL(h.amountCents)}
              </strong>
            </div>
          ))}
          {card.ref !== null && (
            <div className="flex gap-1">
              <input
                type="password"
                autoComplete="off"
                className={field + ' min-w-0'}
                placeholder="Código do comprovante"
                value={code}
                onChange={(e) => update(e.target.value)}
              />
              <button
                disabled={code.trim().length !== 32}
                onClick={recover}
                className="rounded-xl bg-emerald-300 px-3 font-bold text-black disabled:opacity-50"
              >
                Recuperar
              </button>
            </div>
          )}
          <p role="status">{message}</p>
        </div>
      </details>
      {table && card.pin && (
        <input
          className={field}
          placeholder="Código do salão"
          aria-label="Código do salão"
          inputMode="numeric"
          maxLength={8}
          onChange={(e) => setPin?.(e.target.value)}
        />
      )}
      {table && card.balanceCents > 0 && (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={redeem} onChange={(e) => setRedeem?.(e.target.checked)} /> Usar
          até {formatBRL(card.balanceCents)} neste pedido
        </label>
      )}
    </section>
  );
}
