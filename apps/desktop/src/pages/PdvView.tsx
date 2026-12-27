import { menuPhoto } from '../../../web/src/lib/menuPhotos';
function localPhoto(name: string) {
 const file=menuPhoto(name);
 return file ? new URL(`../../../web/public/cardapio/${file}.webp`,import.meta.url).href : undefined;
}
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatBRL,
  type CategoryDTO,
  type OrderChannel,
  type OrderDTO,
  type PaymentMethod,
  type ProductDTO,
  type ThermalReceiptDTO,
} from '@food-saas/shared';
import { Lock, Minus, Plus, Printer, RefreshCw, Search, Trash2, Wallet, WifiOff, X } from 'lucide-react';
import { apiRequest, printOrPreviewReceipt } from '../lib/api';
import {
  enqueueOfflineOrder,
  getOfflineQueue,
  syncOfflineQueue,
} from '../lib/offline-queue';

interface PdvCartItem {
  uid: string;
  product: ProductDTO;
  quantity: number;
  notes: string;
  modifiers: Array<{
    modifierOptionId: string;
    name: string;
    type: 'REQUIRED_SINGLE' | 'EXTRA' | 'REMOVAL';
    priceCents: number;
  }>;
  unitTotalCents: number;
}

interface PaymentSplit {
  id: string;
  method: PaymentMethod;
  amountReais: string;
}

export function PdvView({
  tenantName,
  onReceiptPreview,
}: {
  tenantName: string;
  onReceiptPreview: (text: string) => void;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [cashOpen, setCashOpen] = useState<boolean | null>(null);
  const [openingReais, setOpeningReais] = useState('150,00');
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [tables, setTables] = useState<Array<{ id: string; code: string }>>([]);
  const [activeCatId, setActiveCatId] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const [cart, setCart] = useState<PdvCartItem[]>([]);
  const [channel, setChannel] = useState<OrderChannel>('COUNTER');
  const [tableId, setTableId] = useState('');
  const [ref,setRef]=useState('');
  const [customerName, setCustomerName] = useState('');
  const [discountReais, setDiscountReais] = useState('0');
  const [splits, setSplits] = useState<PaymentSplit[]>([
    { id: 'p1', method: 'PIX', amountReais: '' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [offlineCount, setOfflineCount] = useState(() => getOfflineQueue().length);
  const [syncingOffline, setSyncingOffline] = useState(false);

  // Modal rápido de personalização no PDV
  const [modalProduct, setModalProduct] = useState<ProductDTO | null>(null);
  const [modalSelected, setModalSelected] = useState<Record<string, boolean>>({});
  const [modalNotes, setModalNotes] = useState('');
  const finalizeRef = useRef<() => void>(() => {});

  const loadData = useCallback(async () => {
    const [cashRes, catRes] = await Promise.all([
      apiRequest<{ open: boolean }>('/api/v1/cash-register/current'),
      apiRequest<{ categories: CategoryDTO[]; tables: Array<{ id: string; code: string }> }>(
        '/api/v1/catalog'
      ),
    ]);
    setCashOpen(cashRes.open);
    setCategories(catRes.categories);
    setTables(catRes.tables);
  }, []);

  useEffect(() => {
    loadData().catch(console.error);
    const onOnline = () => {
      syncOfflineQueue()
        .then((res) => setOfflineCount(res.remaining))
        .catch(() => {});
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [loadData]);

  // Atalhos de teclado do PDV: F2 (Buscar), F4 (Finalizar), Esc (Fechar modal)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === 'F4') {
        e.preventDefault();
        finalizeRef.current();
      } else if (e.key === 'Escape' && modalProduct) {
        e.preventDefault();
        setModalProduct(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalProduct]);

  const quickAddWithDefaults = (product: ProductDTO) => {
    const modifiers: PdvCartItem['modifiers'] = [];
    for (const grp of product.modifierGroups) {
      if (grp.type === 'REQUIRED_SINGLE' || grp.minSelect > 0) {
        const def = grp.options.find((o) => o.isDefault) ?? grp.options[0];
        if (def) {
          modifiers.push({
            modifierOptionId: def.id,
            name: def.name,
            type: grp.type,
            priceCents: def.priceCents,
          });
        }
      }
    }
    const unitTotalCents = product.priceCents + modifiers.reduce((s, m) => s + m.priceCents, 0);
    const modKey = modifiers.map((m) => m.modifierOptionId).sort().join(',');

    setCart((prev) => {
      const existing = prev.find(
        (i) =>
          i.product.id === product.id &&
          !i.notes &&
          i.modifiers.map((m) => m.modifierOptionId).sort().join(',') === modKey
      );
      if (existing) {
        return prev.map((i) =>
          i.uid === existing.uid ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [
        ...prev,
        {
          uid: `${product.id}_${Date.now()}`,
          product,
          quantity: 1,
          notes: '',
          modifiers,
          unitTotalCents,
        },
      ];
    });
  };

  const handleOpenCash = async () => {
    const cents = Math.round(Number(openingReais.replace(',', '.')) * 100);
    if (!Number.isFinite(cents) || cents < 0) return;
    await apiRequest('/api/v1/cash-register/open', {
      method: 'POST',
      body: JSON.stringify({ openingCents: cents }),
    });
    setCashOpen(true);
  };

  const handleProductClick = (product: ProductDTO) => {
    if (product.modifierGroups.length === 0) {
      setCart((prev) => {
        const existing = prev.find(
          (i) => i.product.id === product.id && i.modifiers.length === 0 && !i.notes
        );
        if (existing) {
          return prev.map((i) =>
            i.uid === existing.uid ? { ...i, quantity: i.quantity + 1 } : i
          );
        }
        return [
          ...prev,
          {
            uid: `${product.id}_${Date.now()}`,
            product,
            quantity: 1,
            notes: '',
            modifiers: [],
            unitTotalCents: product.priceCents,
          },
        ];
      });
      return;
    }

    const defaults: Record<string, boolean> = {};
    for (const grp of product.modifierGroups) {
      if (grp.type === 'REQUIRED_SINGLE') {
        const def = grp.options.find((o) => o.isDefault) ?? grp.options[0];
        if (def) defaults[def.id] = true;
      }
    }
    setModalSelected(defaults);
    setModalNotes('');
    setModalProduct(product);
  };

  const confirmModalAdd = () => {
    if (!modalProduct) return;
    const modifiers: PdvCartItem['modifiers'] = [];
    for (const grp of modalProduct.modifierGroups) {
      for (const opt of grp.options) {
        if (modalSelected[opt.id]) {
          modifiers.push({
            modifierOptionId: opt.id,
            name: opt.name,
            type: grp.type,
            priceCents: opt.priceCents,
          });
        }
      }
    }
    const unitTotalCents =
      modalProduct.priceCents + modifiers.reduce((s, m) => s + m.priceCents, 0);

    setCart((prev) => [
      ...prev,
      {
        uid: `${modalProduct.id}_${Date.now()}`,
        product: modalProduct,
        quantity: 1,
        notes: modalNotes.trim(),
        modifiers,
        unitTotalCents,
      },
    ]);
    setModalProduct(null);
  };

  const subtotalCents = useMemo(
    () => cart.reduce((s, i) => s + i.unitTotalCents * i.quantity, 0),
    [cart]
  );
  const discountCents = Math.max(
    0,
    Math.round((Number(discountReais.replace(',', '.')) || 0) * 100)
  );
  const totalCents = Math.max(0, subtotalCents - discountCents);

  const finalizeSale = async (directMethod?: PaymentMethod) => {
    if (cart.length === 0 || submitting) return;

    // Regra de negócio: desconto acima de 10% envia o PIN para validação obrigatória no servidor
    let managerPin: string | undefined;
    if (subtotalCents > 0 && discountCents / subtotalCents > 0.1) {
      const pin = prompt('Desconto acima de 10%. Digite o PIN de Gerente/Dono:');
      if (!pin) return;
      managerPin = pin.trim();
    }

    const parsedPayments = directMethod
      ? [{ method: directMethod, amountCents: Math.max(1, totalCents) }]
      : splits.map((sp, idx) => {
          const amount =
            sp.amountReais.trim() !== ''
              ? Math.round(Number(sp.amountReais.replace(',', '.')) * 100)
              : idx === 0 && splits.length === 1
                ? totalCents
                : 0;
          return { method: sp.method, amountCents: Math.max(1, amount) };
        });

    setSubmitting(true);
    const orderPayload = {
      guestRef:ref||undefined,requestKey:crypto.randomUUID(),cardKey:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''),
      channel,
      tableId: channel === 'TABLE' && tableId ? tableId : undefined,
      customerName: customerName.trim() || undefined,
      discountCents,
      managerPin,
      isPaidAtCounter: channel !== 'TABLE',
      items: cart.map((c) => ({
        productId: c.product.id,
        quantity: c.quantity,
        notes: c.notes || undefined,
        modifiers: c.modifiers.map((m) => ({ modifierOptionId: m.modifierOptionId, quantity: 1 })),
      })),
      payments: parsedPayments,
    };

    try {
      const order = await apiRequest<OrderDTO & {receiptCode?:string,guestRef?:string}>('/api/v1/orders', {
        method: 'POST',
        body: JSON.stringify(orderPayload),
      });

      const receipt: ThermalReceiptDTO = {
        notes:'Cashback | Ref. '+(order.guestRef||ref)+(order.receiptCode?' | Guarde seu codigo privado: '+order.receiptCode:''),
        type: 'CUSTOMER',
        tenantName,
        orderNumber: order.number,
        channel: order.channel,
        tableCode: order.tableCode,
        customerName: order.customerName,
        createdAt: order.createdAt,
        items: order.items.map((it) => ({
          quantity: it.quantity,
          name: it.productName,
          unitPriceCents: it.unitPriceCents,
          modifiers: it.modifiers.map((m) => ({
            name: m.name,
            type: m.type,
            priceCents: m.priceCents,
          })),
          notes: it.notes,
        })),
        subtotalCents: order.subtotalCents,
        deliveryFeeCents: order.deliveryFeeCents,
        discountCents: order.discountCents,
        totalCents: order.totalCents,
        payments: order.payments.map((p) => ({
          method: p.method,
          amountCents: p.amountCents,
          status: p.status,
        })),
      };

      const printed = await printOrPreviewReceipt(receipt);
      onReceiptPreview(printed.previewText);

      setCart([]);
      setCustomerName('');setRef('');
      setDiscountReais('0');
      setSplits([{ id: 'p1', method: 'PIX', amountReais: '' }]);
    } catch (err) {
      // Modo Offline: se perdeu rede, enfileira localmente e imprime cupom para não travar a fila do balcão
      if (err instanceof TypeError) {
        if(managerPin){alert('Pedidos com PIN exigem conexão. Confira o caixa antes de tentar de novo.');return}
        enqueueOfflineOrder(orderPayload, totalCents);
        setOfflineCount(getOfflineQueue().length);
        const offlineReceipt = await printOrPreviewReceipt({
          notes:ref?'Cashback após sincronização | Ref. '+ref:'Cashback após sincronização. Guarde seu código privado: '+orderPayload.cardKey,
          type: 'CUSTOMER',
          tenantName: `${tenantName} (MODO OFFLINE)`,
          orderNumber: 0,
          channel,
          customerName: customerName.trim() || undefined,
          createdAt: new Date().toISOString(),
          items: cart.map((c) => ({
            quantity: c.quantity,
            name: c.product.name,
            unitPriceCents: c.unitTotalCents,
            modifiers: c.modifiers.map((m) => ({
              name: m.name,
              type: m.type,
              priceCents: m.priceCents,
            })),
            notes: c.notes || undefined,
          })),
          subtotalCents,
          deliveryFeeCents: 0,
          discountCents,
          totalCents,
          payments: parsedPayments.map((p) => ({
            method: p.method,
            amountCents: p.amountCents,
            status: 'APPROVED',
          })),
        });
        onReceiptPreview(offlineReceipt.previewText);
        setCart([]);
      } else {
        alert(err instanceof Error ? err.message : 'Erro ao registrar venda');
      }
    } finally {
      setSubmitting(false);
    }
  };

  finalizeRef.current = () => {
    void finalizeSale();
  };

  if (cashOpen === false) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-zinc-900 p-8 text-center">
          <Lock className="mx-auto mb-3 h-10 w-10 text-amber-400" />
          <h2 className="text-xl font-black text-white">Caixa Fechado</h2>
          <p className="mt-1 text-xs text-zinc-400">
            Informe o fundo de troco inicial para liberar as vendas no PDV.
          </p>
          <input
            value={openingReais}
            onChange={(e) => setOpeningReais(e.target.value)}
            className="mt-4 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-center text-lg font-black text-white"
          />
          <button
            onClick={handleOpenCash}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-500"
          >
            <Wallet className="h-4 w-4" /> Abrir Caixa Agora
          </button>
        </div>
      </div>
    );
  }

  const allProducts = categories
    .filter((c) => activeCatId === 'ALL' || c.id === activeCatId)
    .flatMap((c) => c.products)
    .filter((p) => p.isAvailable && (!search || p.name.toLowerCase().includes(search.toLowerCase())));

  return (
    <div className="grid h-full grid-cols-12 overflow-hidden">
      {/* Coluna Esquerda: Atalhos e Grade de Produtos */}
      <div className="col-span-7 flex flex-col border-r border-zinc-800 p-4 lg:col-span-8">
        <div className="mb-3 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && allProducts.length === 1) {
                  e.preventDefault();
                  quickAddWithDefaults(allProducts[0]);
                  setSearch('');
                }
              }}
              placeholder="Buscar produto rápido (F2 · Enter adiciona se houver 1)..."
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2 pl-9 pr-8 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                aria-label="Limpar busca"
                onClick={() => setSearch('')}
                className="absolute right-2 top-2 rounded p-0.5 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {offlineCount > 0 && (
            <button
              disabled={syncingOffline}
              onClick={async () => {
                setSyncingOffline(true);
                const res = await syncOfflineQueue();
                setOfflineCount(res.remaining);
                setSyncingOffline(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-300"
            >
              <WifiOff className="h-3.5 w-3.5" />
              {offlineCount} offline
              <RefreshCw className={`h-3.5 w-3.5 ${syncingOffline ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>

        <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
          <button
            onClick={() => setActiveCatId('ALL')}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold ${
              activeCatId === 'ALL' ? 'bg-orange-600 text-white' : 'bg-zinc-900 text-zinc-400'
            }`}
          >
            Todos
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setActiveCatId(c.id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold ${
                activeCatId === c.id ? 'bg-orange-600 text-white' : 'bg-zinc-900 text-zinc-400'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>

        <div className="grid flex-1 auto-rows-max grid-cols-2 gap-2.5 overflow-y-auto pr-1 xl:grid-cols-3">
          {allProducts.map((p) => (
            <div
              key={p.id}
              role="button"
              tabIndex={0}
              onClick={() => handleProductClick(p)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleProductClick(p);
                }
              }}
              className="group flex min-h-[96px] cursor-pointer flex-col justify-between rounded-xl border border-zinc-800 bg-zinc-900/80 p-3.5 text-left transition hover:border-orange-500 hover:bg-zinc-900 active:scale-[0.99]"
            >
              <span className="flex items-center gap-2 text-sm font-bold leading-snug text-white">
                {(p.imageUrl || localPhoto(p.name)) && <img alt="" className="size-12 shrink-0 rounded-lg object-cover" src={p.imageUrl || localPhoto(p.name)} />}
                <span className="flex-1">{p.name}</span>
              </span>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase text-zinc-500">{p.station}</span>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black text-emerald-400">
                    {formatBRL(p.priceCents)}
                  </span>
                  {p.modifierGroups.length > 0 && (
                    <button
                      type="button"
                      title="Adicionar rápido com padrão (1 clique)"
                      onClick={(e) => {
                        e.stopPropagation();
                        quickAddWithDefaults(p);
                      }}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-orange-600/20 text-orange-400 hover:bg-orange-600 hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Coluna Direita: Carrinho & Pagamento Múltiplo */}
      <div className="col-span-5 flex flex-col bg-zinc-900/50 p-4 lg:col-span-4">
        <div className="mb-3 grid grid-cols-4 gap-1">
          {(
            [
              { id: 'COUNTER', label: 'Balcão' },
              { id: 'PICKUP', label: 'Retirada' },
              { id: 'DELIVERY', label: 'Entrega' },
              { id: 'TABLE', label: 'Mesa' },
            ] as const
          ).map((ch) => (
            <button
              key={ch.id}
              onClick={() => setChannel(ch.id)}
              className={`rounded-lg py-1.5 text-[11px] font-bold ${
                channel === ch.id
                  ? 'bg-orange-600 text-white'
                  : 'bg-zinc-900 text-zinc-400 hover:text-white'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>

        <input value={ref} onChange={e=>setRef(e.target.value.toUpperCase())} placeholder="Referência do cartão para acumular (opcional)" maxLength={12} className="mb-2 w-full rounded-lg bg-zinc-950 p-2 text-xs text-white"/>
        <div className="mb-3 flex gap-2">
          <input
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="Nome do cliente (opcional)"
            className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
          />
          {channel === 'TABLE' && (
            <select
              value={tableId}
              onChange={(e) => setTableId(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white"
            >
              <option value="">Mesa...</option>
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          {cart.length === 0 ? (
            <p className="py-12 text-center text-xs text-zinc-500">
              Clique nos produtos à esquerda para iniciar o pedido.
            </p>
          ) : (
            cart.map((it) => (
              <div
                key={it.uid}
                className="rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-white">{it.product.name}</p>
                    {it.modifiers.length > 0 && (
                      <p className="text-[11px] text-zinc-400">
                        {it.modifiers.map((m) => m.name).join(' · ')}
                      </p>
                    )}
                    {it.notes && <p className="text-[11px] text-amber-300">Obs: {it.notes}</p>}
                  </div>
                  <span className="text-xs font-black text-emerald-400">
                    {formatBRL(it.unitTotalCents * it.quantity)}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() =>
                        setCart((prev) =>
                          prev
                            .map((c) =>
                              c.uid === it.uid ? { ...c, quantity: c.quantity - 1 } : c
                            )
                            .filter((c) => c.quantity > 0)
                        )
                      }
                      className="rounded bg-zinc-800 p-1 text-zinc-300"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="text-xs font-bold">{it.quantity}</span>
                    <button
                      onClick={() =>
                        setCart((prev) =>
                          prev.map((c) =>
                            c.uid === it.uid ? { ...c, quantity: c.quantity + 1 } : c
                          )
                        )
                      }
                      className="rounded bg-zinc-800 p-1 text-zinc-300"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <button
                    onClick={() => setCart((prev) => prev.filter((c) => c.uid !== it.uid))}
                    className="text-zinc-500 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Pagamento Múltiplo + Desconto */}
        <div className="mt-3 space-y-2 border-t border-zinc-800 pt-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-zinc-400">Desconto (R$)</span>
            <input
              value={discountReais}
              onChange={(e) => setDiscountReais(e.target.value)}
              className="w-24 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-right text-xs text-white"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-zinc-400">
                {splits.length === 1 ? 'Forma de pagamento (1 clique)' : 'Pagamentos divididos'}
              </span>
              <button
                type="button"
                onClick={() =>
                  setSplits((prev) => [
                    ...prev,
                    { id: `p_${Date.now()}`, method: 'CREDIT_CARD', amountReais: '' },
                  ])
                }
                className="text-[11px] font-bold text-orange-400 hover:underline"
              >
                + Dividir conta
              </button>
            </div>
            {splits.length === 1 ? (
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'PIX', label: 'Pix' },
                    { id: 'CREDIT_CARD', label: 'Crédito' },
                    { id: 'DEBIT_CARD', label: 'Débito' },
                    { id: 'CASH', label: 'Dinheiro' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setSplits([{ id: splits[0].id, method: m.id, amountReais: '' }])
                    }
                    className={`rounded-lg border py-1.5 text-[11px] font-bold transition ${
                      splits[0].method === m.id
                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            ) : (
              splits.map((sp) => (
                <div key={sp.id} className="flex gap-1.5">
                  <select
                    value={sp.method}
                    onChange={(e) =>
                      setSplits((prev) =>
                        prev.map((x) =>
                          x.id === sp.id ? { ...x, method: e.target.value as PaymentMethod } : x
                        )
                      )
                    }
                    className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white"
                  >
                    <option value="PIX">Pix</option>
                    <option value="CREDIT_CARD">Cartão Crédito</option>
                    <option value="DEBIT_CARD">Cartão Débito</option>
                    <option value="CASH">Dinheiro</option>
                  </select>
                  <input
                    value={sp.amountReais}
                    onChange={(e) =>
                      setSplits((prev) =>
                        prev.map((x) =>
                          x.id === sp.id ? { ...x, amountReais: e.target.value } : x
                        )
                      )
                    }
                    placeholder="Valor R$"
                    className="w-24 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-right text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setSplits((prev) => prev.filter((x) => x.id !== sp.id))}
                    className="rounded-lg border border-zinc-800 px-2 text-zinc-500 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="flex items-center justify-between pt-1 text-lg font-black">
            <span>TOTAL</span>
            <span className="text-emerald-400">{formatBRL(totalCents)}</span>
          </div>

          <button
            disabled={cart.length === 0 || submitting}
            onClick={() => void finalizeSale()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-black text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            <Printer className="h-4 w-4" />
            {submitting ? 'Enviando...' : 'Finalizar & Imprimir (F4)'}
          </button>
        </div>
      </div>

      {/* Modal Rápido de Ponto / Extras */}
      {modalProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
            <h3 className="text-lg font-black text-white">{modalProduct.name}</h3>
            <div className="mt-4 space-y-3">
              {modalProduct.modifierGroups.map((grp) => (
                <div key={grp.id}>
                  <p className="mb-1.5 text-xs font-bold text-zinc-400">{grp.name}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {grp.options.map((opt) => {
                      const active = Boolean(modalSelected[opt.id]);
                      return (
                        <button
                          key={opt.id}
                          onClick={() =>
                            setModalSelected((prev) => {
                              const next = { ...prev };
                              if (grp.type === 'REQUIRED_SINGLE') {
                                grp.options.forEach((o) => delete next[o.id]);
                                next[opt.id] = true;
                              } else {
                                next[opt.id] = !next[opt.id];
                              }
                              return next;
                            })
                          }
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                            active
                              ? grp.type === 'REMOVAL'
                                ? 'border-red-500 bg-red-500/20 text-red-200'
                                : 'border-orange-500 bg-orange-500/20 text-orange-200'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                          }`}
                        >
                          {opt.name}
                          {opt.priceCents > 0 ? ` (+${formatBRL(opt.priceCents)})` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <input
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="Observação para cozinha..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setModalProduct(null)}
                className="rounded-lg border border-zinc-700 px-4 py-2 text-xs font-bold text-zinc-300"
              >
                Cancelar
              </button>
              <button
                onClick={confirmModalAdd}
                className="rounded-lg bg-orange-600 px-5 py-2 text-xs font-bold text-white"
              >
                Adicionar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
