'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatBRL } from '@food-saas/shared';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';

export interface RecipeLineDTO {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  quantity: number;
  unitCostCents: number;
  subtotalCents: number;
}

export interface CatalogProductWithRecipe {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  priceCents: number;
  isAvailable: boolean;
  cmvCents: number;
  cmvPercent: number;
  grossProfitCents: number;
  marginPercent: number;
  markup: number;
  recipes: RecipeLineDTO[];
}

export interface IngredientOption {
  id: string;
  name: string;
  unit: string;
  stockQty: number;
  minStockQty: number;
  unitCostCents: number;
  isLowStock: boolean;
}

interface EditableRecipeLine {
  ingredientId: string;
  quantity: number;
}

function computeProductEconomics(params: {
  priceCents: number;
  cmvCents: number;
  packagingCents: number;
  paymentFeePct: number;
  taxPct: number;
  targetNetMarginPct: number;
}) {
  const { priceCents, cmvCents, packagingCents, paymentFeePct, taxPct, targetNetMarginPct } =
    params;

  const variableRate = (paymentFeePct + taxPct) / 100;
  const feesAndTaxCents = Math.round(priceCents * variableRate);
  const totalVariableCostCents = cmvCents + packagingCents + feesAndTaxCents;
  const netProfitCents = priceCents - totalVariableCostCents;
  const grossProfitCents = priceCents - cmvCents;

  const cmvPct = priceCents > 0 ? Number(((cmvCents / priceCents) * 100).toFixed(1)) : 0;
  const grossMarginPct =
    priceCents > 0 ? Number(((grossProfitCents / priceCents) * 100).toFixed(1)) : 0;
  const netMarginPct =
    priceCents > 0 ? Number(((netProfitCents / priceCents) * 100).toFixed(1)) : 0;
  const markup = cmvCents > 0 ? Number((priceCents / cmvCents).toFixed(2)) : 0;

  // Preço sugerido para atingir a meta de margem líquida:
  // Preço * (1 - variableRate - targetNetMargin) = cmvCents + packagingCents
  const denominator = 1 - variableRate - targetNetMarginPct / 100;
  const suggestedPriceCents =
    denominator > 0.05 && cmvCents + packagingCents > 0
      ? Math.ceil((cmvCents + packagingCents) / denominator / 10) * 10 // arredonda p/ múltiplos de R$ 0,10
      : priceCents;

  return {
    feesAndTaxCents,
    totalVariableCostCents,
    grossProfitCents,
    netProfitCents,
    cmvPct,
    grossMarginPct,
    netMarginPct,
    markup,
    suggestedPriceCents,
    belowTarget: cmvCents > 0 && netMarginPct < targetNetMarginPct,
  };
}

export function MenuMarginCalculator({
  products,
  ingredients,
  onSaved,
}: {
  products: CatalogProductWithRecipe[];
  ingredients: IngredientOption[];
  onSaved: () => Promise<void>;
}) {
  // Parâmetros de simulação de custos operacionais
  const [targetNetMarginPct, setTargetNetMarginPct] = useState(45);
  const [packagingReais, setPackagingReais] = useState('1,50');
  const [paymentFeePct, setPaymentFeePct] = useState(2.5);
  const [taxPct, setTaxPct] = useState(6);

  // Produto selecionado no editor de ficha técnica + preço
  const [selectedId, setSelectedId] = useState<string>('');
  const [editPriceReais, setEditPriceReais] = useState('');
  const [editRecipe, setEditRecipe] = useState<EditableRecipeLine[]>([]);
  const [newIngredientId, setNewIngredientId] = useState('');
  const [newIngredientQty, setNewIngredientQty] = useState('1');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const packagingCents = Math.max(
    0,
    Math.round((Number(packagingReais.replace(',', '.')) || 0) * 100)
  );

  const ingredientMap = useMemo(
    () => new Map(ingredients.map((i) => [i.id, i])),
    [ingredients]
  );

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedId) ?? products[0] ?? null,
    [products, selectedId]
  );

  useEffect(() => {
    if (!selectedProduct) return;
    if (!selectedId) setSelectedId(selectedProduct.id);
    setEditPriceReais((selectedProduct.priceCents / 100).toFixed(2).replace('.', ','));
    setEditRecipe(
      selectedProduct.recipes.map((r) => ({
        ingredientId: r.ingredientId,
        quantity: r.quantity,
      }))
    );
    setFeedback(null);
  }, [selectedProduct?.id]);

  // Cálculos globais de todo o cardápio
  const analyzedProducts = useMemo(() => {
    return products.map((p) => {
      const econ = computeProductEconomics({
        priceCents: p.priceCents,
        cmvCents: p.cmvCents,
        packagingCents,
        paymentFeePct,
        taxPct,
        targetNetMarginPct,
      });
      return { product: p, econ };
    });
  }, [products, packagingCents, paymentFeePct, taxPct, targetNetMarginPct]);

  const summary = useMemo(() => {
    const withRecipe = analyzedProducts.filter((a) => a.product.cmvCents > 0);
    const count = withRecipe.length || 1;
    return {
      avgCmvPct: Number(
        (withRecipe.reduce((s, a) => s + a.econ.cmvPct, 0) / count).toFixed(1)
      ),
      avgNetMarginPct: Number(
        (withRecipe.reduce((s, a) => s + a.econ.netMarginPct, 0) / count).toFixed(1)
      ),
      avgNetProfitCents: Math.round(
        withRecipe.reduce((s, a) => s + a.econ.netProfitCents, 0) / count
      ),
      belowTargetCount: withRecipe.filter((a) => a.econ.belowTarget).length,
    };
  }, [analyzedProducts]);

  // Cálculo ao vivo do produto em edição (considera alterações ainda não salvas!)
  const liveEditedCmvCents = useMemo(() => {
    return Math.round(
      editRecipe.reduce((sum, line) => {
        const ing = ingredientMap.get(line.ingredientId);
        return sum + (ing ? ing.unitCostCents * line.quantity : 0);
      }, 0)
    );
  }, [editRecipe, ingredientMap]);

  const liveEditedPriceCents = Math.max(
    0,
    Math.round((Number(editPriceReais.replace(',', '.')) || 0) * 100)
  );

  const liveEcon = useMemo(
    () =>
      computeProductEconomics({
        priceCents: liveEditedPriceCents,
        cmvCents: liveEditedCmvCents,
        packagingCents,
        paymentFeePct,
        taxPct,
        targetNetMarginPct,
      }),
    [liveEditedPriceCents, liveEditedCmvCents, packagingCents, paymentFeePct, taxPct, targetNetMarginPct]
  );

  const addRecipeIngredient = () => {
    const targetIngId = newIngredientId || ingredients[0]?.id;
    const qty = Number(newIngredientQty.replace(',', '.'));
    if (!targetIngId || !Number.isFinite(qty) || qty <= 0) return;

    setEditRecipe((prev) => {
      const exists = prev.find((l) => l.ingredientId === targetIngId);
      if (exists) {
        return prev.map((l) =>
          l.ingredientId === targetIngId ? { ...l, quantity: Number((l.quantity + qty).toFixed(3)) } : l
        );
      }
      return [...prev, { ingredientId: targetIngId, quantity: qty }];
    });
    setNewIngredientQty('1');
  };

  const handleSaveRecipeAndPrice = async () => {
    if (!selectedProduct) return;
    if (liveEditedPriceCents <= 0) {
      alert('Informe um preço de venda válido.');
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      await Promise.all([
        apiFetch(`/api/v1/inventory/products/${selectedProduct.id}/recipe`, {
          method: 'PUT',
          auth: true,
          body: JSON.stringify({
            items: editRecipe.filter((l) => l.quantity > 0),
          }),
        }),
        apiFetch(`/api/v1/catalog/products/${selectedProduct.id}`, {
          method: 'PATCH',
          auth: true,
          body: JSON.stringify({ priceCents: liveEditedPriceCents }),
        }),
      ]);

      await onSaved();
      setFeedback(
        `Ficha técnica e preço (${formatBRL(liveEditedPriceCents)}) atualizados no cardápio!`
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao salvar precificação');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Parâmetros Globais de Simulação */}
      <div className="rounded-2xl border border-orange-500/30 bg-zinc-900/70 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calculator className="h-5 w-5 text-orange-400" />
            <div>
              <h2 className="text-sm font-black uppercase tracking-wider text-white">
                Simulador de Margem & Engenharia de Cardápio
              </h2>
              <p className="text-xs text-zinc-400">
                Ajuste embalagem, taxas e imposto para calcular o lucro líquido real e o preço
                ideal de cada item do cardápio.
              </p>
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
            <label className="block text-[11px] font-bold uppercase text-zinc-400">
              Meta Margem Líquida (%)
            </label>
            <input
              type="number"
              min={5}
              max={85}
              value={targetNetMarginPct}
              onChange={(e) => setTargetNetMarginPct(Number(e.target.value) || 0)}
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm font-black text-orange-300"
            />
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
            <label className="block text-[11px] font-bold uppercase text-zinc-400">
              Embalagem / Item (R$)
            </label>
            <input
              value={packagingReais}
              onChange={(e) => setPackagingReais(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm font-black text-white"
            />
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
            <label className="block text-[11px] font-bold uppercase text-zinc-400">
              Taxa Cartão / Gateway (%)
            </label>
            <input
              type="number"
              step="0.1"
              min={0}
              max={30}
              value={paymentFeePct}
              onChange={(e) => setPaymentFeePct(Number(e.target.value) || 0)}
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm font-black text-white"
            />
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
            <label className="block text-[11px] font-bold uppercase text-zinc-400">
              Imposto / Simples (%)
            </label>
            <input
              type="number"
              step="0.5"
              min={0}
              max={35}
              value={taxPct}
              onChange={(e) => setTaxPct(Number(e.target.value) || 0)}
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm font-black text-white"
            />
          </div>
        </div>

        {/* KPIs Consolidados */}
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <div className="rounded-xl bg-zinc-950/80 p-3">
            <p className="text-[11px] text-zinc-400">CMV Médio do Cardápio</p>
            <p className="text-xl font-black text-white">{summary.avgCmvPct}%</p>
          </div>
          <div className="rounded-xl bg-zinc-950/80 p-3">
            <p className="text-[11px] text-zinc-400">Margem Líquida Média</p>
            <p className="text-xl font-black text-emerald-400">{summary.avgNetMarginPct}%</p>
          </div>
          <div className="rounded-xl bg-zinc-950/80 p-3">
            <p className="text-[11px] text-zinc-400">Lucro Líquido Médio/Item</p>
            <p className="text-xl font-black text-emerald-300">
              {formatBRL(summary.avgNetProfitCents)}
            </p>
          </div>
          <div className="rounded-xl bg-zinc-950/80 p-3">
            <p className="text-[11px] text-zinc-400">Itens Abaixo da Meta ({targetNetMarginPct}%)</p>
            <p
              className={`text-xl font-black ${
                summary.belowTargetCount > 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {summary.belowTargetCount}
            </p>
          </div>
        </div>
      </div>

      {/* Grid Principal: Lista do Cardápio + Editor de Ficha Técnica & Preço */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Lista de Produtos */}
        <div className="lg:col-span-7">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-zinc-400">
              Rentabilidade por Item do Cardápio (clique para editar ficha e preço)
            </h3>

            <div className="space-y-2">
              {analyzedProducts.map(({ product, econ }) => {
                const isSelected = selectedProduct?.id === product.id;
                return (
                  <button
                    key={product.id}
                    onClick={() => setSelectedId(product.id)}
                    className={`w-full rounded-xl border p-3.5 text-left transition ${
                      isSelected
                        ? 'border-orange-500 bg-orange-500/10'
                        : 'border-zinc-800 bg-zinc-950/70 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-zinc-500">
                          {product.categoryName}
                        </span>
                        <p className="text-sm font-black text-white">{product.name}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-black text-white">
                          {formatBRL(product.priceCents)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            econ.belowTarget
                              ? 'bg-red-500/20 text-red-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          {econ.belowTarget && <AlertTriangle className="h-3 w-3" />}
                          Líq. {econ.netMarginPct}%
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 grid grid-cols-4 gap-2 border-t border-zinc-800/70 pt-2 text-[11px]">
                      <div>
                        <span className="text-zinc-500">CMV</span>
                        <p className="font-bold text-zinc-200">
                          {formatBRL(product.cmvCents)} ({econ.cmvPct}%)
                        </p>
                      </div>
                      <div>
                        <span className="text-zinc-500">Lucro Líq.</span>
                        <p
                          className={`font-bold ${
                            econ.netProfitCents > 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {formatBRL(econ.netProfitCents)}
                        </p>
                      </div>
                      <div>
                        <span className="text-zinc-500">Markup</span>
                        <p className="font-bold text-zinc-200">{econ.markup}x</p>
                      </div>
                      <div>
                        <span className="text-zinc-500">Sugerido</span>
                        <p className="font-bold text-amber-300">
                          {formatBRL(econ.suggestedPriceCents)}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Editor Interativo de Ficha Técnica & Precificação */}
        <div className="lg:col-span-5">
          {selectedProduct ? (
            <div className="sticky top-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
              <div className="mb-4">
                <span className="text-[11px] font-bold uppercase text-orange-400">
                  Ficha Técnica & Preço ao Vivo
                </span>
                <h3 className="text-xl font-black text-white">{selectedProduct.name}</h3>
              </div>

              {/* Composição da Ficha Técnica */}
              <div className="mb-4 space-y-2">
                <p className="text-xs font-bold text-zinc-400">Insumos da Receita</p>
                {editRecipe.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-zinc-800 p-3 text-xs text-zinc-500">
                    Nenhum insumo vinculado ainda. Adicione abaixo para calcular o CMV.
                  </p>
                ) : (
                  editRecipe.map((line) => {
                    const ing = ingredientMap.get(line.ingredientId);
                    const cost = ing ? Math.round(ing.unitCostCents * line.quantity) : 0;
                    return (
                      <div
                        key={line.ingredientId}
                        className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold text-white">
                            {ing?.name ?? line.ingredientId}
                          </p>
                          <p className="text-[11px] text-zinc-500">
                            {formatBRL(ing?.unitCostCents ?? 0)}/{ing?.unit} · Subtotal{' '}
                            <strong className="text-zinc-300">{formatBRL(cost)}</strong>
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="any"
                            min={0.1}
                            value={line.quantity}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setEditRecipe((prev) =>
                                prev.map((l) =>
                                  l.ingredientId === line.ingredientId
                                    ? { ...l, quantity: Number.isFinite(val) ? val : 0 }
                                    : l
                                )
                              );
                            }}
                            className="w-16 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-right font-bold text-white"
                          />
                          <span className="w-6 text-zinc-400">{ing?.unit}</span>
                          <button
                            onClick={() =>
                              setEditRecipe((prev) =>
                                prev.filter((l) => l.ingredientId !== line.ingredientId)
                              )
                            }
                            className="p-1 text-zinc-500 hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}

                {/* Adicionar Insumo à Receita */}
                <div className="flex gap-1.5 pt-1">
                  <select
                    value={newIngredientId || ingredients[0]?.id || ''}
                    onChange={(e) => setNewIngredientId(e.target.value)}
                    className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-white"
                  >
                    {ingredients.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} ({i.unit})
                      </option>
                    ))}
                  </select>
                  <input
                    value={newIngredientQty}
                    onChange={(e) => setNewIngredientQty(e.target.value)}
                    placeholder="Qtd"
                    className="w-16 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-2 text-right text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={addRecipeIngredient}
                    className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-3 py-2 text-xs font-bold text-white hover:bg-orange-600"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                </div>
              </div>

              {/* Simulador de Preço e Raio-X Financeiro */}
              <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/90 p-4">
                <div className="flex items-end justify-between gap-2">
                  <div className="flex-1">
                    <label className="mb-1 block text-[11px] font-bold uppercase text-zinc-400">
                      Preço de Venda no Cardápio (R$)
                    </label>
                    <input
                      value={editPriceReais}
                      onChange={(e) => setEditPriceReais(e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-lg font-black text-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setEditPriceReais(
                        (liveEcon.suggestedPriceCents / 100).toFixed(2).replace('.', ',')
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2.5 text-xs font-bold text-amber-300 hover:bg-amber-500/25"
                    title={`Aplicar preço sugerido para ${targetNetMarginPct}% de margem líquida`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Usar {formatBRL(liveEcon.suggestedPriceCents)}
                  </button>
                </div>

                <div className="space-y-1.5 border-t border-zinc-800 pt-3 text-xs">
                  <div className="flex justify-between text-zinc-400">
                    <span>CMV Insumos ({liveEcon.cmvPct}%)</span>
                    <span className="font-semibold text-zinc-200">
                      -{formatBRL(liveEditedCmvCents)}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Embalagem</span>
                    <span className="font-semibold text-zinc-200">
                      -{formatBRL(packagingCents)}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Taxas + Imposto ({(paymentFeePct + taxPct).toFixed(1)}%)</span>
                    <span className="font-semibold text-zinc-200">
                      -{formatBRL(liveEcon.feesAndTaxCents)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-zinc-800 pt-2 text-sm font-black">
                    <span className="text-white">Lucro Líquido Real</span>
                    <span
                      className={
                        liveEcon.belowTarget ? 'text-red-400' : 'text-emerald-400'
                      }
                    >
                      {formatBRL(liveEcon.netProfitCents)} ({liveEcon.netMarginPct}%)
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-zinc-500">
                    <span>Margem Bruta: {liveEcon.grossMarginPct}%</span>
                    <span>Markup sobre CMV: {liveEcon.markup}x</span>
                  </div>
                </div>
              </div>

              {feedback && (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" /> {feedback}
                </div>
              )}

              <button
                disabled={saving}
                onClick={handleSaveRecipeAndPrice}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-black text-white transition hover:bg-emerald-500 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Salvando...' : 'Salvar Ficha Técnica e Preço no Cardápio'}
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-sm text-zinc-500">
              Selecione um produto à esquerda para simular margem e editar a ficha técnica.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
