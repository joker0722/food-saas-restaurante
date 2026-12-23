'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
export function Addresses({
  scope,
  value,
  choose,
}: {
  scope?: string;
  value: string;
  choose: (s: string) => void;
}) {
  const [list, set] = useState<string[]>([]);
  const [error, say] = useState('');
  const key = 'addresses:' + scope;
  useEffect(() => {
    try {
      set(JSON.parse(localStorage.getItem(key) || '[]'));
    } catch {}
  }, [key]);
  function save(address: string) {
    const next = list.includes(address)
      ? list.filter((x) => x !== address)
      : [address, ...list].slice(0, 5);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      set(next);
    } catch {
      say('Armazenamento indisponível');
    }
  }
  return (
    <div className="space-y-1 text-sm">
      {scope &&
        list.map((x) => (
          <div key={x} className="flex">
            <button className="min-h-11 flex-1 text-left text-orange-300" onClick={() => choose(x)}>
              {x}
            </button>
            <button className="size-11" aria-label="Excluir endereço" onClick={() => save(x)}>
              ×
            </button>
          </div>
        ))}
      <input
        placeholder="CEP para preencher a rua"
        inputMode="numeric"
        autoComplete="postal-code"
        maxLength={9}
        className="min-h-11 w-full rounded-xl bg-zinc-950 px-3"
        onChange={async (e) => {
          const field = e.currentTarget,
            cep = field.value.replace(/\D/g, '');
          say('');
          if (cep.length !== 8) return;
          try {
            const r = await apiFetch<{ address: string }>('/api/v1/public/cep/' + cep);
            if (field.value.replace(/\D/g, '') === cep) choose(r.address + ', ');
          } catch {
            say('CEP indisponível. Preencha a rua manualmente.');
          }
        }}
      />
      {error}
      {scope && value.trim() && !list.includes(value) && (
        <button onClick={() => save(value)} className="min-h-11 text-orange-300">
          Salvar endereço neste aparelho
        </button>
      )}
    </div>
  );
}
