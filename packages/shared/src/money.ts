export function formatBRL(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(safe / 100);
}

export function reaisToCents(reais: number): number {
  return Math.round(reais * 100);
}

export function sumCents(values: number[]): number {
  return values.reduce((acc, v) => acc + Math.trunc(v), 0);
}

export function calculateMarginPercent(priceCents: number, costCents: number): number {
  if (priceCents <= 0) return 0;
  return Number((((priceCents - costCents) / priceCents) * 100).toFixed(1));
}

export function calculateCmvPercent(priceCents: number, costCents: number): number {
  if (priceCents <= 0) return 0;
  return Number(((costCents / priceCents) * 100).toFixed(1));
}
