'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { can, Staff } from '@/lib/access';
import { formatBRL } from '@food-saas/shared';
import { Alerts } from './Alerts';

type Devices = {
  mfa: boolean;
  current: string;
  devices: { id: string; device: string; createdAt: string }[];
};
export function DevicePanel({ user }: { user: Staff }) {
  const [data, set] = useState<Devices>();
  const [setup, show] = useState<{ qr: string; challenge: string }>();
  const [pw, password] = useState('');
  const [otp, code] = useState('');
  const [msg, say] = useState('');
  const url = '/api/v1/auth/devices';
  const refresh = () =>
    apiFetch<Devices>(url)
      .then(set)
      .catch((e) => say(e.message));
  useEffect(() => {
    void refresh();
  }, []);
  const btn = 'min-h-11 rounded-xl bg-zinc-800 px-4 text-sm font-bold text-orange-300';
  async function mfa() {
    try {
      const r = await apiFetch<{ uri?: string; challenge: string }>('/api/v1/auth/mfa', {
        method: 'POST',
        body: JSON.stringify({ password: pw, otp: otp || undefined, challenge: setup?.challenge }),
      });
      if (r.uri) {
        show({ qr: await (await import('qrcode')).toDataURL(r.uri), challenge: r.challenge });
        say('Leia com seu autenticador e digite o código.');
      } else {
        show(undefined);
        password('');
        code('');
        say('Segurança atualizada. Outras sessões foram encerradas.');
        await refresh();
      }
    } catch (e) {
      say((e as Error).message);
    }
  }
  return (
    <section className="space-y-3 rounded-3xl border border-white/10 bg-zinc-900 p-4 text-sm">
      <Alerts />
      {can(user, 'manage_team') && (
        <button
          className={btn}
          onClick={async () => {
            const pin = prompt(
              'Código do salão para pedidos por mesa (4 a 8 dígitos). Deixe vazio para desativar.',
            );
            if (pin === null) return;
            try {
              await apiFetch('/api/v1/marketing/salon-pin', {
                method: 'PUT',
                body: JSON.stringify({ pin }),
              });
              say(pin ? 'Código do salão ativado' : 'Código desativado');
            } catch (e) {
              say((e as Error).message);
            }
          }}
        >
          Código do salão
        </button>
      )}
      {can(user, 'manage_marketing', 'manage_cash_register') && (
        <button
          className={btn}
          onClick={async () => {
            const ref = prompt('Referência pública do cartão (12 caracteres)');
            if (!ref) return;
            try {
              const r = await apiFetch<{ balanceCents: number; totalOrders: number }>(
                '/api/v1/marketing/card/' + encodeURIComponent(ref.trim()),
              );
              say(formatBRL(r.balanceCents) + ' disponíveis · ' + r.totalOrders + ' compras');
            } catch (e) {
              say((e as Error).message);
            }
          }}
        >
          Consultar cashback
        </button>
      )}
      {data && (
        <details>
          <summary className="cursor-pointer py-3 font-bold">
            Meus dispositivos · {data.devices.length}
          </summary>
          {data.devices.map((d) => (
            <div key={d.id} className="border-t border-white/10 py-2">
              <p className="break-words text-xs text-zinc-400">{d.device}</p>
              {new Date(d.createdAt).toLocaleString('pt-BR')}{' '}
              {d.id === data.current ? (
                ' · Neste aparelho'
              ) : (
                <button
                  className={btn}
                  onClick={() =>
                    apiFetch(url + '/' + d.id, { method: 'DELETE' })
                      .then(refresh)
                      .catch((e) => say(e.message))
                  }
                >
                  Encerrar
                </button>
              )}
            </div>
          ))}
        </details>
      )}
      {data && ['OWNER', 'MANAGER'].includes(user.role) && (
        <details
          onToggle={(e) => {
            if (!e.currentTarget.open) {
              show(undefined);
              password('');
              code('');
            }
          }}
        >
          <summary className="cursor-pointer py-3 font-bold">
            Duas etapas · {data.mfa ? 'Ativadas' : 'Desativadas'}
          </summary>
          <p>
            Ao alterar, os outros aparelhos serão desconectados. Guarde uma cópia segura no seu
            autenticador.
          </p>
          <input
            className="my-2 min-h-11 w-full rounded-xl bg-zinc-950 px-3"
            placeholder="Senha atual"
            type="password"
            value={pw}
            onChange={(e) => password(e.target.value)}
          />
          {setup && <img src={setup.qr} alt="QR de configuração do autenticador" />}
          {(data.mfa || setup) && (
            <input
              className="my-2 min-h-11 w-full rounded-xl bg-zinc-950 px-3"
              placeholder="Código de 6 dígitos"
              inputMode="numeric"
              value={otp}
              onChange={(e) => code(e.target.value)}
            />
          )}
          <button onClick={mfa} className={btn}>
            {data.mfa ? 'Desativar' : setup ? 'Confirmar ativação' : 'Configurar autenticador'}
          </button>
        </details>
      )}
      <p role="status" className="text-amber-200">
        {msg}
      </p>
    </section>
  );
}
