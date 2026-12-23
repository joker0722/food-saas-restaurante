'use client';
import { FoodArt } from '@/components/FoodArt';

import { useMemo, useState } from 'react';
import { formatBRL, type ProductDTO } from '@food-saas/shared';
import { Check, Minus, Pizza, Plus, Sparkles, X } from 'lucide-react';

export interface PizzaSelectionResult {
  firstFlavor: ProductDTO;
  secondFlavor: ProductDTO | null;
  crustOption: {
    modifierOptionId: string;
    name: string;
    priceCents: number;
    type: 'REQUIRED_SINGLE' | 'EXTRA' | 'REMOVAL';
  } | null;
  quantity: number;
  notes: string;
  unitTotalCents: number;
}

export function PizzaBuilderModal({
  pizzas, initialId,
  onClose,
  onConfirm,
}: {
  pizzas: ProductDTO[];
  initialId?: string;
  onClose: () => void;
  onConfirm: (result: PizzaSelectionResult) => void;
}) {
  const [mode, setMode] = useState<'WHOLE' | 'HALF_HALF'>('WHOLE');
  const [firstId, setFirstId] = useState<string>(initialId || pizzas[0]?.id || '');
  const [secondId, setSecondId] = useState<string>(pizzas.find(p=>p.id!==firstId)?.id ?? pizzas[0]?.id ?? '');
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');

  const firstFlavor = useMemo(
    () => pizzas.find((p) => p.id === firstId) ?? pizzas[0],
    [pizzas, firstId]
  );
  const secondFlavor = useMemo(
    () => (mode === 'HALF_HALF' ? pizzas.find((p) => p.id === secondId) ?? firstFlavor : null),
    [mode, pizzas, secondId, firstFlavor]
  );

  // Grupo de Borda Recheada vindo dos modificadores da pizza
  const crustGroup = useMemo(() => {
    if (!firstFlavor) return null;
    return (
      firstFlavor.modifierGroups.find((g) => g.name.toLowerCase().includes('borda')) ??
      firstFlavor.modifierGroups[0] ??
      null
    );
  }, [firstFlavor]);

  const [selectedCrustId, setSelectedCrustId] = useState<string>(() => {
    const grp = firstFlavor?.modifierGroups.find((g) => g.name.toLowerCase().includes('borda'));
    const def = grp?.options.find((o) => o.isDefault) ?? grp?.options[0];
    return def?.id ?? '';
  });

  const selectedCrust = useMemo(() => {
    if (!crustGroup) return null;
    return (
      crustGroup.options.find((o) => o.id === selectedCrustId) ??
      crustGroup.options.find((o) => o.isDefault) ??
      crustGroup.options[0] ??
      null
    );
  }, [crustGroup, selectedCrustId]);

  if (!firstFlavor) return null;

  const basePriceCents =
    mode === 'HALF_HALF' && secondFlavor
      ? Math.max(firstFlavor.priceCents, secondFlavor.priceCents)
      : firstFlavor.priceCents;

  const crustPriceCents = selectedCrust?.priceCents ?? 0;
  const unitTotalCents = basePriceCents + crustPriceCents;

  const handleConfirm = () => {
    onConfirm({
      firstFlavor,
      secondFlavor: mode === 'HALF_HALF' ? secondFlavor : null,
      crustOption: selectedCrust
        ? {
            modifierOptionId: selectedCrust.id,
            name: selectedCrust.name,
            priceCents: selectedCrust.priceCents,
            type: crustGroup?.type ?? 'REQUIRED_SINGLE',
          }
        : null,
      quantity,
      notes: notes.trim(),
      unitTotalCents,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl">
        {/* Cabeçalho fixo */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-800 px-4 py-4 sm:px-6 sm:py-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-orange-600 text-white shadow-lg shadow-rose-600/25 sm:h-12 sm:w-12">
              <Pizza className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-black text-white sm:text-xl">Monte sua Pizza</h3>
              <p className="text-xs leading-snug text-zinc-400">
                Escolha inteira ou meio a meio e finalize com sua borda recheada.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 rounded-xl p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Corpo com rolagem interna limpa */}
        <div className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-4 sm:px-6 sm:py-5">
          {/* Seletor Inteira vs Meio a Meio */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMode('WHOLE')}
              className={`min-w-0 rounded-2xl border p-3 text-left transition sm:p-4 ${
                mode === 'WHOLE'
                  ? 'border-orange-500 bg-orange-500/15 shadow-lg shadow-orange-950/30'
                  : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
              }`}
            >
              <p className="text-xs font-black text-white sm:text-sm">Pizza Inteira</p>
              <p className="mt-0.5 text-[11px] leading-snug text-zinc-400 sm:text-xs">
                1 sabor completo
              </p>
            </button>

            <button
              type="button"
              onClick={() => setMode('HALF_HALF')}
              className={`min-w-0 rounded-2xl border p-3 text-left transition sm:p-4 ${
                mode === 'HALF_HALF'
                  ? 'border-rose-500 bg-rose-500/15 shadow-lg shadow-rose-950/30'
                  : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
              }`}
            >
              <p className="text-xs font-black text-white sm:text-sm">Meio a Meio</p>
              <p className="mt-0.5 text-[11px] leading-snug text-zinc-400 sm:text-xs">
                2 sabores · cobra o maior
              </p>
            </button>
          </div>

          {/* Cards de Seleção de Sabores: 1 card (Inteira) ou 2 cards (Meio a Meio) */}
          <div
            className={`mt-4 grid grid-cols-1 gap-3.5 sm:mt-5 sm:gap-4 ${
              mode === 'HALF_HALF' ? 'md:grid-cols-2' : ''
            }`}
          >
            {/* Card 1: Sabor Único ou 1ª Metade */}
            <div className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3.5 sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-orange-400">
                  {mode === 'WHOLE' ? 'Escolha o Sabor da Pizza' : '1ª Metade da Pizza'}
                </h4>
                <span className="shrink-0 text-[11px] text-zinc-500">{pizzas.length} sabores</span>
              </div>

              <div className="max-h-56 space-y-2 overflow-y-auto pr-0.5 sm:max-h-60">
                {pizzas.map((p) => {
                  const selected = firstId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setFirstId(p.id)}
                      className={`flex w-full min-w-0 items-start justify-between gap-2 rounded-xl border p-3 text-left transition ${
                        selected
                          ? 'border-orange-500 bg-orange-500/15'
                          : 'border-zinc-800/80 bg-zinc-900/70 hover:border-zinc-700'
                      }`}
                    >
                      <FoodArt product={p} className="size-14 shrink-0 rounded-xl"/>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="break-words text-xs font-extrabold text-white">{p.name}</p>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0 text-orange-400" />}
                        </div>
                        {p.description && (
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-zinc-400">
                            {p.description}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 text-xs font-black text-emerald-400">
                        {formatBRL(p.priceCents)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Card 2: Somente no modo Meio a Meio */}
            {mode === 'HALF_HALF' && (
              <div className="min-w-0 rounded-2xl border border-rose-500/30 bg-zinc-950/70 p-3.5 sm:p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-rose-400">
                    2ª Metade da Pizza
                  </h4>
                  <span className="shrink-0 text-[11px] text-zinc-500">{pizzas.length} sabores</span>
                </div>

                <div className="max-h-56 space-y-2 overflow-y-auto pr-0.5 sm:max-h-60">
                  {pizzas.map((p) => {
                    const selected = secondId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSecondId(p.id)}
                        className={`flex w-full min-w-0 items-start justify-between gap-2 rounded-xl border p-3 text-left transition ${
                          selected
                            ? 'border-rose-500 bg-rose-500/15'
                            : 'border-zinc-800/80 bg-zinc-900/70 hover:border-zinc-700'
                        }`}
                      >
                        <FoodArt product={p} className="size-14 shrink-0 rounded-xl"/>
                      <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="break-words text-xs font-extrabold text-white">{p.name}</p>
                            {selected && <Check className="h-3.5 w-3.5 shrink-0 text-rose-400" />}
                          </div>
                          {p.description && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-zinc-400">
                              {p.description}
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 text-xs font-black text-emerald-400">
                          {formatBRL(p.priceCents)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Sistema de Bordas Recheadas (grid-cols-1 + min-w-0 impede overflow no iOS) */}
          {crustGroup && crustGroup.options.length > 0 && (
            <div className="mt-4 min-w-0 overflow-hidden rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3.5 sm:mt-5 sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-amber-300">
                  <Sparkles className="h-4 w-4 shrink-0" /> Bordas Recheadas
                </h4>
                <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
                  Escolha 1 opção
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {crustGroup.options.map((opt) => {
                  const active = selectedCrust?.id === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedCrustId(opt.id)}
                      className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition ${
                        active
                          ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{opt.name}</span>
                      <span className="shrink-0 whitespace-nowrap text-emerald-400">
                        {opt.priceCents > 0 ? `+${formatBRL(opt.priceCents)}` : 'Grátis'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Observação */}
          <div className="mt-4">
            <label className="mb-1 block text-xs font-semibold text-zinc-400">
              Observações da pizza (ex.: bem assada, sem cebola, cortar em 8)
            </label>
            <input
              maxLength={120}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Opcional (máx. 120 caracteres)"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Rodapé fixo de confirmação — sempre visível e limpo no celular */}
        <div className="pizza-action safe-actions flex shrink-0 items-center gap-2.5 border-t border-zinc-800 bg-zinc-900/95 px-4 py-3.5 pb-5 sm:gap-4 sm:px-6 sm:py-4">
          <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 px-2 py-2 sm:gap-2.5 sm:px-2.5">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              className="p-1 text-zinc-400 hover:text-white"
              aria-label="Diminuir quantidade"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-5 text-center text-sm font-black">{quantity}</span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(50,q + 1))}
              className="p-1 text-zinc-400 hover:text-white"
              aria-label="Aumentar quantidade"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleConfirm}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl bg-gradient-to-r from-rose-600 to-orange-600 px-4 py-3 text-xs font-extrabold text-white shadow-lg shadow-rose-950/40 transition hover:brightness-110 sm:px-5 sm:py-3.5 sm:text-sm"
          >
            <span className="truncate">
              Adicionar {mode === 'HALF_HALF' ? 'Meio a Meio' : 'Pizza'}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-lg bg-black/20 px-2 py-0.5 font-black">
              {formatBRL(unitTotalCents * quantity)}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
