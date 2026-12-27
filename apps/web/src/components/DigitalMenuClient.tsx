'use client';
import {Wallet} from '@/components/Wallet';
import {Addresses} from './Addresses';

import { useEffect, useMemo, useState } from 'react';
import { MobileMenu } from './MobileMenu';
import { FoodArt } from './FoodArt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  formatBRL,
  type DeliveryZoneDTO,
  type OrderDTO,
  type PaymentMethod,
  type ProductDTO,
  type PublicMenuDTO,
} from '@food-saas/shared';
import {
  CheckCircle2,
  Clock,
  Coffee,
  CreditCard,
  Crosshair,
  Download,
  Flame,
  Gift,
  MapPin,
  Minus,
  Phone,
  Pizza,
  Plus,
  Search,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Store,
  Tag,
  Truck,
  User,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { PizzaBuilderModal, type PizzaSelectionResult } from './PizzaBuilderModal';
import { CustomerAccountModal, type CustomerProfile } from './CustomerAccountModal';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface CartItem {
  uid: string;
  product: ProductDTO;
  secondHalfProduct?: ProductDTO | null;
  quantity: number;
  notes: string;
  selectedModifiers: Array<{
    modifierOptionId: string;
    name: string;
    priceCents: number;
    type: 'REQUIRED_SINGLE' | 'EXTRA' | 'REMOVAL';
    quantity: number;
  }>;
  unitTotalCents: number;
}

function ProductVisualThumb({product}:{product:ProductDTO}) {
  return <FoodArt product={product} className="size-20 shrink-0 rounded-2xl bg-zinc-950/50"/>;
}

export function DigitalMenuClient({ slug }: { slug: string }) {
  const router = useRouter();
  const [menu, setMenu] = useState<PublicMenuDTO | null>(null);
  const [offline,setOffline]=useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  // Pizza Builder dedicado (1 card para Inteira ou 2 cards para Meio a Meio + Bordas Recheadas)
  const [pizzaId, setPizzaId] = useState('');
  const [pizzaBuilderOpen, setPizzaBuilderOpen] = useState(false);

  // Conta do Cliente + PWA Install
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);

  // Modal padrão (burgers/porções/bebidas)
  const [customizingProduct, setCustomizingProduct] = useState<ProductDTO | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, number>>({});
  const [itemNotes, setItemNotes] = useState('');
  const [itemQty, setItemQty] = useState(1);

  // Carrinho & Checkout + GPS do Cliente
  useEffect(() => {
    if (!menu || !/^[a-z0-9-]+$/i.test(slug)) return;
    sessionStorage.setItem('fs_current_store', slug);
    if (JSON.parse(localStorage.getItem('fs_cookie_consent_v1') || 'null')?.choice === 'accepted') {
      localStorage.setItem('fs_last_store', slug);
    }
  }, [slug, menu]);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState<'CART' | 'CHECKOUT'>('CART');
  const [channel, setChannel] = useState<'DELIVERY' | 'PICKUP'>('DELIVERY');
  const [selectedZoneId, setSelectedZoneId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [customerLat, setCustomerLat] = useState<number | undefined>(undefined);
  const [customerLng, setCustomerLng] = useState<number | undefined>(undefined);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('PIX');
  const [changeForReais, setChangeForReais] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountCents: number;
    label: string;
  } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [cashbackBalanceCents, setCashbackBalanceCents] = useState(0);
  const [redeemCashback, setRedeemCashback] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  useEffect(() => {
    setLoading(true);
    apiFetch<PublicMenuDTO>(`/api/v1/public/${slug}/menu`)
      .then((data) => {
        setMenu(data);
        try{sessionStorage.setItem('menu:'+slug,JSON.stringify(data))}catch{}
        if (data.deliveryZones[0]) setSelectedZoneId(data.deliveryZones[0].id);
      })
      .catch((err: Error) => {
        const cached=sessionStorage.getItem('menu:'+slug);
        if(cached&&err instanceof TypeError){setMenu(JSON.parse(cached));setOffline(true)}
        else setError(err.message)
      })
      .finally(() => setLoading(false));

    // Carrega sessão do cliente se estiver logado
    apiFetch<{ customer: CustomerProfile }>(`/api/v1/public/${slug}/customers/me`)
      .then((res) => {
        setCustomer(res.customer);
        if (res.customer.name) setCustomerName(res.customer.name);
        if (res.customer.phone) setCustomerPhone(res.customer.phone);
        if (res.customer.defaultAddress) setDeliveryAddress(res.customer.defaultAddress);
        if (res.customer.addressLat && res.customer.addressLng) {
          setCustomerLat(res.customer.addressLat);
          setCustomerLng(res.customer.addressLng);
        }
      })
      .catch(() => {});
    // Atualiza automaticamente o tempo médio real (chapa + fila + trânsito) a cada 45s
    const etaTimer = setInterval(() => {
      apiFetch<PublicMenuDTO>(`/api/v1/public/${slug}/menu`)
        .then((fresh) => {
          setOffline(false);
          setMenu((prev) =>
            prev
              ? {
                  ...prev,
                  tenant: fresh.tenant,
                  deliveryZones: fresh.deliveryZones,
                }
              : fresh
          );
        })
        .catch(() => {});
    }, 45_000);

    return () => clearInterval(etaTimer);
  }, [slug]);

  const [whatsapp,setWhatsapp]=useState(false);
  useEffect(()=>{
    const down=()=>setOffline(true);
    const up=()=>apiFetch<PublicMenuDTO>('/api/v1/public/'+slug+'/menu').then(data=>{setMenu(data);setOffline(false)}).catch(down);
    window.addEventListener('online',up);window.addEventListener('offline',down);
    return ()=>{window.removeEventListener('online',up);window.removeEventListener('offline',down)};
  },[slug]);
  const basketKey='last:'+slug+':'+(customer?.id??'guest');
  const [last,setLast]=useState<CartItem[]>([]);
  useEffect(()=>{try{setLast(JSON.parse(sessionStorage.getItem(basketKey)||localStorage.getItem(basketKey)||'[]'))}catch{}},[basketKey]);
  function repeat(){
    const products=menu?.categories.flatMap(c=>c.products)??[];
    const updated=last.map(c=>{
      const product=products.find(p=>p.id===c.product.id);
      const secondHalfProduct=c.secondHalfProduct?products.find(p=>p.id===c.secondHalfProduct?.id):undefined;
      if(!product||(c.secondHalfProduct&&!secondHalfProduct)||JSON.stringify(product.modifierGroups)!==JSON.stringify(c.product.modifierGroups)||product.priceCents!==c.product.priceCents||secondHalfProduct?.priceCents!==c.secondHalfProduct?.priceCents)return null;
      return {...c,product,secondHalfProduct};
    });
    if(updated.some(x=>!x))return alert('O cardápio mudou. Revise os itens antes de pedir de novo.');
    setCart(updated as CartItem[]);setCheckoutStep('CART');setCartOpen(true);
  }

  const allPizzas = useMemo(() => {
    if (!menu) return [];
    return menu.categories.flatMap((c) => c.products).filter((p) => p.allowHalfAndHalf);
  }, [menu]);

  const openProductModal = (product: ProductDTO) => {
    if (product.allowHalfAndHalf && allPizzas.length > 0) {
      setPizzaId(product.id);
      setPizzaBuilderOpen(true);
      return;
    }
    const defaults: Record<string, number> = {};
    for (const grp of product.modifierGroups) {
      if (grp.type === 'REQUIRED_SINGLE') {
        const def = grp.options.find((o) => o.isDefault) ?? grp.options[0];
        if (def) defaults[def.id] = 1;
      }
    }
    setSelectedOptions(defaults);
    setItemNotes('');
    setItemQty(1);
    setCustomizingProduct(product);
  };

  const handlePizzaConfirm = (res: PizzaSelectionResult) => {
    setCart((prev) => [
      ...prev,
      {
        uid: `pizza_${res.firstFlavor.id}_${Date.now()}_${Math.random()}`,
        product: res.firstFlavor,
        secondHalfProduct: res.secondFlavor,
        quantity: res.quantity,
        notes: res.notes,
        selectedModifiers: res.crustOption
          ? [{ ...res.crustOption, quantity: 1 }]
          : [],
        unitTotalCents: res.unitTotalCents,
      },
    ]);
    setPizzaBuilderOpen(false);
    setCheckoutStep('CART');
    setCartOpen(true);
  };

  const toggleOption = (group: ProductDTO['modifierGroups'][number], optionId: string) => {
    setSelectedOptions((prev) => {
      const next = { ...prev };
      if (group.type === 'REQUIRED_SINGLE') {
        for (const opt of group.options) delete next[opt.id];
        next[optionId] = 1;
        return next;
      }
      if (next[optionId]) {
        delete next[optionId];
        return next;
      }
      const currentInGroup = group.options.reduce((acc, o) => acc + (next[o.id] ?? 0), 0);
      if (currentInGroup >= group.maxSelect) return prev;
      next[optionId] = 1;
      return next;
    });
  };

  const modalLiveTotalCents = useMemo(() => {
    if (!customizingProduct) return 0;
    let extras = 0;
    for (const grp of customizingProduct.modifierGroups) {
      for (const opt of grp.options) {
        const q = selectedOptions[opt.id] ?? 0;
        if (q > 0) extras += opt.priceCents * q;
      }
    }
    return (customizingProduct.priceCents + extras) * itemQty;
  }, [customizingProduct, selectedOptions, itemQty]);

  const addCustomizedToCart = () => {
    if (!customizingProduct) return;

    const selectedModifiers: CartItem['selectedModifiers'] = [];
    for (const grp of customizingProduct.modifierGroups) {
      let groupCount = 0;
      for (const opt of grp.options) {
        const q = selectedOptions[opt.id] ?? 0;
        if (q > 0) {
          groupCount += q;
          selectedModifiers.push({
            modifierOptionId: opt.id,
            name: opt.name,
            priceCents: opt.priceCents,
            type: grp.type,
            quantity: q,
          });
        }
      }
      if (groupCount < grp.minSelect) {
        alert(`Escolha pelo menos ${grp.minSelect} opção em "${grp.name}".`);
        return;
      }
    }

    const modifiersTotal = selectedModifiers.reduce((s, m) => s + m.priceCents * m.quantity, 0);
    const unitTotalCents = customizingProduct.priceCents + modifiersTotal;

    setCart((prev) => [
      ...prev,
      {
        uid: `${customizingProduct.id}_${Date.now()}_${Math.random()}`,
        product: customizingProduct,
        quantity: itemQty,
        notes: itemNotes.trim(),
        selectedModifiers,
        unitTotalCents,
      },
    ]);
    setCustomizingProduct(null);
    setCheckoutStep('CART');
    setCartOpen(true);
  };

  const adjustQuantity = (uid: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.uid === uid
            ? { ...item, quantity: Math.min(50, item.quantity + delta) }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const quickAddDirect = (product: ProductDTO) => {
    const hasRequired = product.allowHalfAndHalf || product.modifierGroups.some((g) => g.minSelect > 0);
    if (hasRequired) {
      openProductModal(product);
      return;
    }
    const existing = cart.find(
      (item) => item.product.id === product.id && !item.notes && !item.selectedModifiers.length
    );
    if (existing) {
      adjustQuantity(existing.uid, 1);
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        uid: `${product.id}_${Date.now()}`,
        product,
        quantity: 1,
        notes: '',
        selectedModifiers: [],
        unitTotalCents: product.priceCents,
      },
    ]);
  };

  const quickAddUpsell = (product: ProductDTO) => {
    if (product.allowHalfAndHalf || product.modifierGroups.length) {
      setCartOpen(false);
      openProductModal(product);
      return;
    }
    const existing = cart.find(item => item.product.id === product.id && !item.notes && !item.selectedModifiers.length);
    if (existing) {
      adjustQuantity(existing.uid, 1);
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        uid: `${product.id}_${Date.now()}`,
        product,
        quantity: 1,
        notes: '',
        selectedModifiers: [],
        unitTotalCents: product.priceCents,
      },
    ]);
  };

  const captureCheckoutGps = () => {
    if (!navigator.geolocation) {
      setGpsNotice('GPS não suportado neste navegador.');
      return;
    }
    setGpsNotice('Capturando sua localização GPS...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCustomerLat(pos.coords.latitude);
        setCustomerLng(pos.coords.longitude);
        setGpsNotice(
          `✓ GPS capturado (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`
        );
      },
      () => setGpsNotice('Permissão de GPS negada — o motoboy usará o endereço digitado.')
    );
  };

  const handleInstallAppClick = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
      return;
    }
    setInstallHelpOpen(true);
  };

  const selectedZone: DeliveryZoneDTO | undefined = useMemo(
    () => menu?.deliveryZones.find((z) => z.id === selectedZoneId),
    [menu, selectedZoneId]
  );

  const subtotalCents = useMemo(
    () => cart.reduce((acc, item) => acc + item.unitTotalCents * item.quantity, 0),
    [cart]
  );
  const totalItemsCount = useMemo(() => cart.reduce((s, i) => s + i.quantity, 0), [cart]);

  const freeDeliveryMin = menu?.tenant.freeDeliveryMinCents ?? 0;
  const freeDeliveryReached = Boolean(freeDeliveryMin && subtotalCents >= freeDeliveryMin);
  const freeDeliveryRemaining = freeDeliveryMin ? Math.max(0, freeDeliveryMin - subtotalCents) : 0;

  const deliveryFeeCents =
    channel === 'DELIVERY' ? (freeDeliveryReached ? 0 : (selectedZone?.feeCents ?? 0)) : 0;

  useEffect(() => {
    setAppliedCoupon(null);
  }, [subtotalCents, deliveryFeeCents, customerPhone]);

  const couponDiscountCents = appliedCoupon?.discountCents ?? 0;
  const cashbackDiscountCents =
    redeemCashback && cashbackBalanceCents > 0
      ? Math.min(
          cashbackBalanceCents,
          Math.max(0, subtotalCents + deliveryFeeCents - couponDiscountCents - 1)
        )
      : 0;
  const totalCents = Math.max(
    0,
    subtotalCents + deliveryFeeCents - couponDiscountCents - cashbackDiscountCents
  );

  const applyCoupon = async () => {
    if (!couponInput.trim()) return;
    setCouponError(null);
    try {
      const res = await apiFetch<{
        code: string;
        discountCents: number;
        label: string;
      }>(`/api/v1/public/${slug}/coupons/validate`, {
        method: 'POST',
        body: JSON.stringify({
          code: couponInput.trim(),
          subtotalCents,
          deliveryFeeCents,
          customerPhone: customerPhone.trim() || undefined,
        }),
      });
      setAppliedCoupon(res);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(err instanceof Error ? err.message : 'Cupom inválido');
    }
  };

  const submitOrder = async () => {
    if(offline||!navigator.onLine)return alert('Seu carrinho está nesta aba. Reconecte para confirmar o pedido.');
    if (!customerName.trim() || !customerPhone.trim()) {
      alert('Preencha seu nome e WhatsApp.');
      return;
    }
    if (channel === 'DELIVERY' && !deliveryAddress.trim()) {
      alert('Informe o endereço completo para entrega.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await apiFetch<OrderDTO>(`/api/v1/public/${slug}/orders`, {
        method: 'POST',
        body: JSON.stringify({
          channel,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          deliveryAddress: channel === 'DELIVERY' ? deliveryAddress.trim() : undefined,
          deliveryZoneId: channel === 'DELIVERY' ? selectedZoneId : undefined,
          customerLat: channel === 'DELIVERY' ? customerLat : undefined,
          customerLng: channel === 'DELIVERY' ? customerLng : undefined,
          paymentMethod,
          couponCode: appliedCoupon?.code,
          redeemCashback,whatsappOptIn:whatsapp,
          changeForCents:
            paymentMethod === 'CASH' && changeForReais
              ? Math.round(Number(changeForReais.replace(',', '.')) * 100)
              : undefined,
          notes: orderNotes.trim() || undefined,
          items: cart.map((c) => ({
            productId: c.product.id,
            secondHalfProductId: c.secondHalfProduct?.id,
            quantity: c.quantity,
            notes: c.notes || undefined,
            modifiers: c.selectedModifiers.map((m) => ({
              modifierOptionId: m.modifierOptionId,
              quantity: m.quantity,
            })),
          })),
        }),
      });

      try{(JSON.parse(localStorage.getItem('fs_cookie_consent_v1')||'{}').choice==='accepted'?localStorage:sessionStorage).setItem(basketKey,JSON.stringify(cart.map(c=>({...c,notes:''}))))}catch{}
      setRedeemCashback(false);
      setCart([]);
      setAppliedCoupon(null);
      setCartOpen(false);
      router.push(`/pedido/${created.trackingToken}`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao enviar pedido');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-zinc-400">
        <div className="flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl bg-orange-500/20 text-orange-400">
          <Flame className="h-6 w-6" />
        </div>
        <p className="text-sm font-medium">Preparando cardápio...</p>
      </div>
    );
  }

  if (error || !menu) {
    return (
      <div className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-4 px-6 text-center">
        <Store className="h-12 w-12 text-orange-400" />
        <h1 className="text-xl font-bold text-white">Não foi possível carregar o cardápio</h1>
        <p className="text-sm text-zinc-400">
          {error ?? 'Verifique se a API Fastify está ativa na porta 3333.'}
        </p>
      </div>
    );
  }

  const suggestions = menu.upsellProducts.filter(p => !cart.some(item =>
    item.product.id === p.id || item.secondHalfProduct?.id === p.id
  ));
  const featuredProducts = menu.categories.flatMap((c) => c.products).filter((p) => p.isFeatured);
  const lowestPizzaPrice = allPizzas.length
    ? Math.min(...allPizzas.map((p) => p.priceCents))
    : 0;

  return (
    <div className="min-h-screen pb-32 text-zinc-100">
      {offline&&<p role="status" className="bg-amber-300 p-3 text-center text-sm font-bold text-black">Sem conexão · Você pode montar o carrinho e confirmar ao reconectar.</p>}
      <Wallet slug={slug} refresh={String(cartOpen)+basketKey} onBalance={setCashbackBalanceCents}/>
      {!!last.length&&!cart.length&&<button onClick={repeat} className="mx-auto block min-h-11 rounded-full bg-orange-400/10 px-5 text-sm font-bold text-orange-300">↻ Repetir último pedido</button>}
      <MobileMenu menu={menu} customerName={customer?.name} account={()=>setAccountModalOpen(true)}
        open={openProductModal} add={quickAddUpsell} category={activeCategoryId} select={setActiveCategoryId}
        search={search} change={setSearch}
        counts={cart.reduce((map, item)=>map.set(item.product.id,(map.get(item.product.id) || 0)+item.quantity),new Map<string,number>())}/>
      <div className="hidden sm:block">
      {/* Hero Banner */}
      <header className="relative overflow-hidden border-b border-zinc-800/80 bg-gradient-to-b from-orange-950/50 via-zinc-950/90 to-zinc-950">
        <div className="pointer-events-none absolute -top-24 right-0 h-72 w-72 rounded-full bg-orange-500/15 blur-3xl" />
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-orange-500/40 bg-gradient-to-br from-orange-500 to-amber-600 text-white shadow-xl shadow-orange-600/25">
                <Flame className="h-8 w-8" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                      menu.tenant.isOpen
                        ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                        : 'border-red-500/30 bg-red-500/15 text-red-300'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full bg-current ${menu.tenant.isOpen ? 'animate-pulse' : ''}`}
                    />
                    {menu.tenant.isOpen ? 'Aberto agora' : 'Fechado no momento'}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-0.5 text-xs text-zinc-300">
                    <Clock className="h-3.5 w-3.5 text-orange-400" />
                    {menu.tenant.estimatedMinutesMin}–{menu.tenant.estimatedMinutesMax} min
                    {menu.tenant.liveEta && (
                      <span
                        className={`ml-1 rounded px-1 py-0.2 text-[9px] font-bold uppercase ${
                          menu.tenant.liveEta.loadLevel === 'HIGH'
                            ? 'bg-red-500/20 text-red-300'
                            : menu.tenant.liveEta.loadLevel === 'MODERATE'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {menu.tenant.liveEta.loadLevel === 'HIGH'
                          ? 'Pico'
                          : menu.tenant.liveEta.loadLevel === 'MODERATE'
                            ? 'Movimentado'
                            : 'Tempo real'}
                      </span>
                    )}
                  </span>
                </div>
                <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                  {menu.tenant.name}
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {menu.tenant.customerPermissions?.customer_table_qr !== false && (
                <Link
                  href={`/${slug}/mesa`}
                  className="inline-flex items-center gap-1.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-3 text-xs font-bold text-amber-200 transition hover:border-amber-400 hover:bg-amber-500/20"
                >
                  <UtensilsCrossed className="h-4 w-4 text-amber-400" />
                  <span className="text-left">Pedir na mesa<small className="block font-medium text-amber-100/80">Sem login</small></span>
                </Link>
              )}

              <button
                onClick={() => setAccountModalOpen(true)}
                className="inline-flex items-center gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/90 px-4 py-3 text-xs font-bold text-zinc-200 transition hover:border-orange-500/60 hover:text-white"
              >
                <User className="h-4 w-4 text-orange-400" />
                <span>
                  {customer?.name ? `Olá, ${customer.name.split(' ')[0]}` : 'Entrar / Cadastrar'}
                </span>
              </button>

              <button
                onClick={() => {
                  setCheckoutStep('CART');
                  setCartOpen(true);
                }}
                className="hidden items-center gap-2.5 rounded-2xl bg-gradient-to-r from-orange-600 to-amber-600 px-5 py-3 text-sm font-extrabold text-white shadow-lg shadow-orange-600/25 transition hover:brightness-110 sm:flex"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Carrinho ({totalItemsCount})</span>
                <span className="rounded-lg bg-black/25 px-2.5 py-0.5">
                  {formatBRL(subtotalCents)}
                </span>
              </button>
            </div>
          </div>

          <div className="relative mt-5 sm:mt-6">
            <Search className="pointer-events-none absolute left-4 top-3.5 h-4 w-4 text-zinc-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar burger, pizza, borda ou bebida..."
              className="w-full rounded-2xl border border-zinc-800 bg-zinc-900/80 py-3 pl-11 pr-10 text-sm text-white placeholder-zinc-500 backdrop-blur-md transition focus:border-orange-500 focus:bg-zinc-900 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                aria-label="Limpar busca"
                onClick={() => setSearch('')}
                className="absolute right-3 top-3 rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Card Destaque: Monte sua Pizza (layout mobile-first limpo sem espaços vazios) */}
        {!search && allPizzas.length > 0 && (
          <section className="mb-8">
            <button
              type="button"
              onClick={() => {setPizzaId(''); setPizzaBuilderOpen(true);}}
              className="group flex w-full flex-col gap-4 rounded-3xl border border-rose-500/35 bg-gradient-to-r from-rose-950/60 via-zinc-900 to-orange-950/40 p-4 text-left shadow-xl transition hover:-translate-y-0.5 hover:border-rose-400 sm:flex-row sm:items-center sm:justify-between sm:p-6"
            >
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-orange-600 text-white shadow-lg shadow-rose-600/30 sm:h-14 sm:w-14">
                    <Pizza className="h-6 w-6 sm:h-7 sm:w-7" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-rose-300">
                        Inteira ou Meio a Meio
                      </span>
                      <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-amber-300">
                        Bordas Recheadas
                      </span>
                    </div>
                    <h2 className="mt-1 text-base font-black leading-tight text-white group-hover:text-rose-200 sm:text-xl">
                      Monte sua Pizza ({allPizzas.length} sabores)
                    </h2>
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Escolha 1 sabor (inteira) ou 2 sabores (metade/metade) e adicione borda de
                  Catupiry, Cheddar, Cream Cheese ou Chocolate.
                </p>
              </div>
              <div className="flex w-full items-center justify-between gap-3 border-t border-rose-500/20 pt-3 sm:w-auto sm:border-t-0 sm:pt-0">
                <div className="text-left sm:text-right">
                  <span className="block text-[10px] uppercase text-zinc-400">A partir de</span>
                  <span className="text-lg font-black text-emerald-400">
                    {formatBRL(lowestPizzaPrice)}
                  </span>
                </div>
                <span className="shrink-0 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-extrabold text-white transition group-hover:bg-rose-500">
                  Montar Pizza →
                </span>
              </div>
            </button>
          </section>
        )}

        {/* Destaques */}
        {!search && featuredProducts.length > 0 && (
          <section className="mb-10">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-orange-400">
                <Sparkles className="h-4 w-4" /> Mais Pedidos da Casa
              </h2>
              <span className="text-xs text-zinc-500">Feitos na chapa na hora</span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {featuredProducts.slice(0, 4).map((prod) => (
                <button
                  key={prod.id}
                  onClick={() => openProductModal(prod)}
                  className="group relative flex items-center justify-between gap-4 overflow-hidden rounded-2xl border border-orange-500/25 bg-gradient-to-br from-zinc-900/95 to-zinc-900/60 p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-orange-500/70 hover:shadow-xl hover:shadow-orange-950/30"
                >
                  <div className="min-w-0 flex-1">
                    <span className="inline-block rounded-md bg-orange-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-orange-300">
                      Destaque
                    </span>
                    <h3 className="mt-1.5 text-base font-extrabold text-white group-hover:text-orange-300">
                      {prod.name}
                    </h3>
                    {prod.description && (
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-zinc-400">
                        {prod.description}
                      </p>
                    )}
                    <div className="mt-3 flex items-center gap-3">
                      <span className="text-base font-black text-emerald-400">
                        {formatBRL(prod.priceCents)}
                      </span>
                      <span className="text-xs font-bold text-orange-400 opacity-85 group-hover:opacity-100">
                        Montar pedido →
                      </span>
                    </div>
                  </div>
                  <ProductVisualThumb product={prod} />
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Categorias Sticky */}
        <div className="sticky top-0 z-20 -mx-4 mb-8 border-y border-zinc-800/70 bg-zinc-950/85 px-4 py-3 backdrop-blur-xl sm:-mx-6 sm:px-6">
          <div className="flex gap-2 overflow-x-auto pb-0.5">
            <button
              onClick={() => setActiveCategoryId('ALL')}
              className={`shrink-0 rounded-full px-4 py-2 text-xs font-bold transition ${
                activeCategoryId === 'ALL'
                  ? 'bg-orange-600 text-white shadow-md shadow-orange-600/30'
                  : 'border border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:border-zinc-700 hover:text-white'
              }`}
            >
              Todos
            </button>
            {menu.categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setActiveCategoryId(cat.id)}
                className={`shrink-0 rounded-full px-4 py-2 text-xs font-bold transition ${
                  activeCategoryId === cat.id
                    ? 'bg-orange-600 text-white shadow-md shadow-orange-600/30'
                    : 'border border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:border-zinc-700 hover:text-white'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        {/* Lista de Produtos por Categoria */}
        <div className="space-y-10">
          {menu.categories
            .filter((c) => activeCategoryId === 'ALL' || c.id === activeCategoryId)
            .map((cat) => {
              const filtered = cat.products.filter(
                (p) =>
                  !search ||
                  p.name.toLowerCase().includes(search.toLowerCase()) ||
                  p.description?.toLowerCase().includes(search.toLowerCase())
              );
              if (filtered.length === 0) return null;

              const isPizzaCategory = filtered.every((p) => p.allowHalfAndHalf);

              return (
                <section key={cat.id}>
                  <div className="mb-4 flex items-baseline justify-between border-b border-zinc-800/70 pb-2">
                    <h2 className="text-xl font-extrabold tracking-tight text-white">{cat.name}</h2>
                    <span className="text-xs text-zinc-500">
                      {isPizzaCategory
                        ? `${filtered.length} sabores · Inteira ou Meio a Meio`
                        : `${filtered.length} opções`}
                    </span>
                  </div>

                  {isPizzaCategory ? (
                    <button
                      type="button"
                      onClick={() => {setPizzaId(''); setPizzaBuilderOpen(true);}}
                      className="group flex w-full items-center justify-between gap-4 rounded-2xl border border-rose-500/30 bg-zinc-900/70 p-5 text-left transition hover:border-rose-400 hover:bg-zinc-900"
                    >
                      <ProductVisualThumb product={filtered[0]} />
                      <div>
                        <p className="text-base font-black text-white group-hover:text-rose-300">
                          Abrir Cardápio de Pizzas — Inteira ou Meio a Meio + Bordas Recheadas
                        </p>
                        <p className="mt-1 text-xs text-zinc-400">
                          Sabores disponíveis: {filtered.map((p) => p.name.replace(/^Pizza\s+/i, '')).join(' · ')}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-xl bg-rose-600 px-4 py-2 text-xs font-extrabold text-white">
                        Escolher Sabores →
                      </span>
                    </button>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                      {filtered.map((prod) => {
                        const simpleCartItem = cart.find(
                          (item) =>
                            item.product.id === prod.id &&
                            !item.notes &&
                            item.selectedModifiers.length === 0
                        );
                        const canQuickAdd =
                          !prod.allowHalfAndHalf &&
                          prod.modifierGroups.every((g) => g.minSelect === 0);
                        return (
                          <div
                            key={prod.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => openProductModal(prod)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openProductModal(prod);
                              }
                            }}
                            className="group flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-zinc-700 hover:bg-zinc-900"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h3 className="text-sm font-extrabold text-white group-hover:text-orange-300">
                                  {prod.name}
                                </h3>
                                {prod.isCombo && (
                                  <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-300">
                                    COMBO
                                  </span>
                                )}
                              </div>
                              {prod.description && (
                                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-zinc-400">
                                  {prod.description}
                                </p>
                              )}
                              <div className="mt-3 flex items-center justify-between">
                                <span className="text-base font-black text-emerald-400">
                                  {formatBRL(prod.priceCents)}
                                </span>
                                {simpleCartItem ? (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-zinc-950 p-0.5"
                                  >
                                    <button
                                      type="button"
                                      aria-label={`Remover 1 ${prod.name}`}
                                      onClick={() => adjustQuantity(simpleCartItem.uid, -1)}
                                      className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-zinc-800 text-white hover:bg-zinc-700"
                                    >
                                      <Minus className="h-3.5 w-3.5" />
                                    </button>
                                    <span className="min-w-[1.25rem] text-center text-xs font-black text-white">
                                      {simpleCartItem.quantity}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={`Adicionar mais 1 ${prod.name}`}
                                      onClick={() => adjustQuantity(simpleCartItem.uid, 1)}
                                      className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-orange-600 text-white hover:bg-orange-500"
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={canQuickAdd ? `Adicionar ${prod.name} em 1 clique` : `Personalizar ${prod.name}`}
                                    title={canQuickAdd ? 'Adicionar em 1 clique' : 'Escolher opções'}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      quickAddDirect(prod);
                                    }}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-orange-600/20 text-orange-400 transition hover:bg-orange-600 hover:text-white group-hover:bg-orange-600 group-hover:text-white"
                                  >
                                    <Plus className="h-4 w-4" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <ProductVisualThumb product={prod} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
        </div>
      </div>

      </div>
      {/* Rodapé Informativo Público + Botão Baixar Aplicativo do Cliente (sem links de admin!) */}
      <footer className="mt-5 border-t sm:mt-12 border-zinc-800/80 bg-zinc-950/90">
        <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
          <div className="grid gap-6 sm:grid-cols-4">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-600 text-white">
                  <Flame className="h-4 w-4" />
                </div>
                <span className="text-base font-extrabold text-white">{menu.tenant.name}</span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-zinc-400">
                Pedidos preparados na hora com ingredientes selecionados. Entrega rápida e retirada
                no balcão.
              </p>
            </div>

            <div className="space-y-2.5 text-xs text-zinc-400">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                Atendimento & Contato
              </h3>
              <p className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                <span>Terça a Domingo · 18h00 às 23h30</span>
              </p>
              {menu.tenant.phone && (
                <p className="flex items-center gap-2">
                  <Phone className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                  <span>{menu.tenant.phone}</span>
                </p>
              )}
              <p className="flex items-center gap-2">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                <span>Entrega local e retirada no balcão</span>
              </p>
            </div>

            <div className="space-y-2.5 text-xs text-zinc-400">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                Formas de Pagamento
              </h3>
              <p className="flex items-center gap-2">
                <CreditCard className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Pix, Cartão de Crédito/Débito e Dinheiro</span>
              </p>
              <p className="text-[11px] text-zinc-500">
                Tempo médio de entrega: {menu.tenant.estimatedMinutesMin}–
                {menu.tenant.estimatedMinutesMax} minutos.
              </p>
            </div>

            {/* Botão Baixar Aplicativo do Cliente */}
            <div className="space-y-2.5 text-xs">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                Nosso Aplicativo
              </h3>
              <p className="text-zinc-400">
                Instale o app no celular para pedir mais rápido e acompanhar o motoboy no mapa em
                tempo real.
              </p>
              <button
                type="button"
                onClick={handleInstallAppClick}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-md shadow-orange-950/40 transition hover:brightness-110"
              >
                <Download className="h-4 w-4" /> Baixar Aplicativo
              </button>
            </div>
          </div>

          <div className="mt-8 border-t border-zinc-800/70 pt-5 text-center text-[11px] text-zinc-500">
            © {new Date().getFullYear()} {menu.tenant.name}. Todos os direitos reservados · Tecnologia{' '}
            <strong className="text-orange-400">MesaFlow</strong> by WOW Systems.
          </div>
        </div>
      </footer>

      {/* Barra Flutuante Inferior do Carrinho */}
      {totalItemsCount > 0 && !cartOpen && (
        <div className="floating-bag fixed inset-x-0 bottom-4 z-40 mx-auto max-w-xl px-4">
          <div className="flex w-full items-center gap-2 rounded-2xl border border-orange-400/30 bg-gradient-to-r from-orange-600 to-amber-600 p-1.5 text-white shadow-2xl shadow-orange-950/60">
            <button
              onClick={() => {
                setCheckoutStep('CART');
                setCartOpen(true);
              }}
              className="flex flex-1 items-center justify-between rounded-xl px-3.5 py-2 transition hover:bg-black/15"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/25 text-xs font-black">
                  {totalItemsCount}
                </span>
                <span className="text-sm font-extrabold">Sacola</span>
              </div>
              <span className="text-base font-black">{formatBRL(subtotalCents)}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCheckoutStep('CHECKOUT');
                setCartOpen(true);
              }}
              className="shrink-0 rounded-xl bg-zinc-950/90 px-4 py-2.5 text-xs font-black text-orange-300 transition hover:bg-zinc-950 hover:text-white"
            >
              Finalizar →
            </button>
          </div>
        </div>
      )}

      {/* Modal Montador de Pizza */}
      {pizzaBuilderOpen && allPizzas.length > 0 && (
        <PizzaBuilderModal
          pizzas={allPizzas}
          initialId={pizzaId}
          onClose={() => setPizzaBuilderOpen(false)}
          onConfirm={handlePizzaConfirm}
        />
      )}

      {/* Modal Conta do Cliente & Login Unificado (Google + Equipe) */}
      {accountModalOpen && (
        <CustomerAccountModal
          slug={slug}
          customer={customer}
          googleClientId={menu.tenant.googleClientId}
          onClose={() => setAccountModalOpen(false)}
          onAuthSuccess={(profile) => {
            setCustomer(profile);
            setAccountModalOpen(false);
            if (profile.name) setCustomerName(profile.name);
            if (profile.phone) setCustomerPhone(profile.phone);
            if (profile.defaultAddress) setDeliveryAddress(profile.defaultAddress);
            if (profile.addressLat && profile.addressLng) {
              setCustomerLat(profile.addressLat);
              setCustomerLng(profile.addressLng);
            }
          }}
          onLogout={() => setCustomer(null)}
        />
      )}

      {/* Modal de Instruções para Instalar Aplicativo PWA */}
      {installHelpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-orange-400" />
                <h3 className="text-base font-black text-white">Instalar App {menu.tenant.name}</h3>
              </div>
              <button
                onClick={() => setInstallHelpOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs text-zinc-300">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3">
                <p className="font-bold text-white">Android (Chrome)</p>
                <p className="mt-1 text-zinc-400">
                  Toque nos <strong>3 pontinhos (⋮)</strong> no canto superior direito e clique em{' '}
                  <strong>&ldquo;Instalar aplicativo&rdquo;</strong> ou &ldquo;Adicionar à tela inicial&rdquo;.
                </p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3">
                <p className="font-bold text-white">iPhone (Safari)</p>
                <p className="mt-1 text-zinc-400">
                  Toque no botão <strong>Compartilhar (↑)</strong> na barra inferior e escolha{' '}
                  <strong>&ldquo;Adicionar à Tela de Início&rdquo;</strong>.
                </p>
              </div>
              <p className="text-[11px] text-zinc-500">
                Após instalar, o ícone fica na tela do seu celular com acesso rápido ao cardápio e
                rastreamento GPS dos seus pedidos!
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Personalização de Burgers & Porções */}
      {customizingProduct && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4">
          <div role="dialog" aria-label={customizingProduct.name} className="product-sheet max-h-[93dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-zinc-800 bg-zinc-900 p-4 shadow-2xl sm:rounded-3xl sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <ProductVisualThumb product={customizingProduct} />
                <div>
                  <h3 className="text-xl font-black text-white">{customizingProduct.name}</h3>
                  {customizingProduct.description && (
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                      {customizingProduct.description}
                    </p>
                  )}
                </div>
              </div>
              <button
                aria-label="Fechar produto" onClick={() => setCustomizingProduct(null)}
                className="rounded-xl p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-5">
              {customizingProduct.modifierGroups.map((grp) => (
                <div key={grp.id} className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h4 className="text-sm font-bold text-white">{grp.name}</h4>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        grp.minSelect > 0
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {grp.minSelect > 0 ? 'Obrigatório' : `Opcional (máx. ${grp.maxSelect})`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {grp.options.map((opt) => {
                      const active = Boolean(selectedOptions[opt.id]);
                      const isRemoval = grp.type === 'REMOVAL';
                      return (
                        <button
                          key={opt.id}
                          onClick={() => toggleOption(grp, opt.id)}
                          className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                            active
                              ? isRemoval
                                ? 'border-red-500 bg-red-500/20 text-red-200'
                                : 'border-orange-500 bg-orange-500/20 text-orange-200'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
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

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-zinc-400">
                  Observação para a chapa (máx. 120 caracteres)
                </label>
                <input
                  maxLength={120}
                  value={itemNotes}
                  onChange={(e) => setItemNotes(e.target.value)}
                  placeholder="Ex.: mandar molho à parte"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white focus:border-orange-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="product-action mt-6 flex items-center justify-between gap-2 border-t border-zinc-800 pt-4">
              <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
                <button
                  aria-label="Diminuir quantidade" onClick={() => setItemQty((q) => Math.max(1, q - 1))}
                  className="p-1 text-zinc-400 hover:text-white"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-6 text-center font-black">{itemQty}</span>
                <button
                  aria-label="Aumentar quantidade" onClick={() => setItemQty((q) => Math.min(50, q + 1))}
                  className="p-1 text-zinc-400 hover:text-white"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              <button
                onClick={addCustomizedToCart}
                className="flex flex-1 items-center justify-between rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 px-5 py-3 text-sm font-extrabold text-white transition hover:brightness-110"
              >
                <span>Adicionar</span>
                <span>{formatBRL(modalLiveTotalCents)}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drawer Carrinho + Checkout + GPS do Cliente */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm">
          <div role="dialog" aria-label="Sacola" className="bag-panel flex h-full w-full max-w-md flex-col border-l border-zinc-800 bg-zinc-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 p-4">
              <h3 className="text-lg font-black text-white">
                {checkoutStep === 'CART' ? 'Sua Sacola' : 'Finalizar Pedido'}
              </h3>
              <button
                aria-label="Fechar sacola" onClick={() => setCartOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {freeDeliveryMin > 0 && cart.length > 0 && (
              <div className="border-b border-zinc-800 bg-zinc-950/70 px-4 py-2.5 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-zinc-300">
                  <Truck className="h-3.5 w-3.5 text-emerald-400" />
                  {freeDeliveryReached
                    ? 'Parabéns! Você ganhou Frete Grátis!'
                    : `Faltam ${formatBRL(freeDeliveryRemaining)} para Frete Grátis`}
                </span>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-orange-500 to-emerald-400 transition-all"
                    style={{
                      width: `${Math.min(100, Math.round((subtotalCents / freeDeliveryMin) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4">
              {checkoutStep === 'CART' ? (
                <>
                  {cart.length === 0 ? (
                    <p className="py-12 text-center text-sm text-zinc-500">
                      Sua sacola está vazia. Escolha seu pedido!
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {cart.map((item) => (
                        <div
                          key={item.uid}
                          className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-white">
                                {item.secondHalfProduct
                                  ? `1/2 ${item.product.name} + 1/2 ${item.secondHalfProduct.name}`
                                  : item.product.name}
                              </p>
                              {item.selectedModifiers.length > 0 && (
                                <p className="mt-0.5 text-xs text-zinc-400">
                                  {item.selectedModifiers.map((m) => m.name).join(' · ')}
                                </p>
                              )}
                              {item.notes && (
                                <p className="mt-0.5 text-xs italic text-amber-300">
                                  Obs: {item.notes}
                                </p>
                              )}
                            </div>
                            <span className="text-sm font-black text-emerald-400">
                              {formatBRL(item.unitTotalCents * item.quantity)}
                            </span>
                          </div>
                          <div className="mt-2 flex items-center justify-between">
                            <button onClick={() => setCart(prev=>prev.filter(c=>c.uid!==item.uid))}
                              className="min-h-11 pr-4 text-[13px] font-semibold text-rose-300">Remover</button>
                            <div className="flex items-center rounded-2xl border border-zinc-700 bg-zinc-900">
                              <button aria-label={'Diminuir '+item.product.name} disabled={item.quantity===1}
                                className="grid size-11 place-items-center text-orange-300 disabled:opacity-30"
                                onClick={()=>adjustQuantity(item.uid,-1)}><Minus size={18}/></button>
                              <span aria-live="polite" className="w-6 text-center font-bold">{item.quantity}</span>
                              <button aria-label={'Aumentar '+item.product.name} disabled={item.quantity>=50}
                                className="grid size-11 place-items-center text-orange-300 disabled:opacity-30"
                                onClick={()=>adjustQuantity(item.uid,1)}><Plus size={18}/></button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {suggestions.length > 0 && (
                    <div className="mt-6 rounded-2xl border border-orange-500/30 bg-orange-500/5 p-3.5">
                      <p className="mb-2.5 flex items-center gap-1.5 text-xs font-extrabold text-orange-300">
                        <Sparkles className="h-3.5 w-3.5" /> Que tal completar seu pedido?
                      </p>
                      <div className="space-y-2">
                        {suggestions.map((up) => (
                          <div
                            key={up.id}
                            className="flex items-center justify-between rounded-xl bg-zinc-900/90 px-3 py-2"
                          >
                            <div>
                              <p className="text-xs font-bold text-white">{up.name}</p>
                              <p className="text-xs text-zinc-400">{formatBRL(up.priceCents)}</p>
                            </div>
                            <button
                              onClick={() => quickAddUpsell(up)}
                              className="ml-2 shrink-0 whitespace-nowrap rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-orange-500"
                            >
                              + Levar
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    {(['DELIVERY', 'PICKUP'] as const).map((ch) => (
                      <button
                        key={ch}
                        onClick={() => setChannel(ch)}
                        className={`rounded-xl border py-2.5 text-xs font-bold ${
                          channel === ch
                            ? 'border-orange-500 bg-orange-500/20 text-orange-200'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                        }`}
                      >
                        {ch === 'DELIVERY' ? 'Entrega (Motoboy)' : 'Retirada no Balcão'}
                      </button>
                    ))}
                  </div>

                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Seu nome completo"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
                  />
                  {process.env.NEXT_PUBLIC_WHATSAPP_ENABLED==='true'&&<label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={whatsapp} onChange={e=>setWhatsapp(e.target.checked)}/> Receber atualizações por WhatsApp</label>}
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="WhatsApp (ex.: 11 99999-9999)"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
                  />

                  {cashbackBalanceCents > 0 && (
                    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                      <span className="flex items-center gap-2 font-bold text-amber-200">
                        <Gift className="h-4 w-4 text-amber-400" />
                        Usar saldo disponível ({formatBRL(cashbackBalanceCents)})
                      </span>
                      <input
                        type="checkbox"
                        checked={redeemCashback}
                        onChange={(e) => setRedeemCashback(e.target.checked)}
                        className="h-4 w-4 accent-amber-500"
                      />
                    </label>
                  )}

                  {channel === 'DELIVERY' && (
                    <>
                      <select
                        value={selectedZoneId}
                        onChange={(e) => setSelectedZoneId(e.target.value)}
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
                      >
                        {menu.deliveryZones.map((z) => (
                          <option key={z.id} value={z.id}>
                            {z.name} — Taxa {formatBRL(z.feeCents)} ({z.estimatedMinutes} min)
                          </option>
                        ))}
                      </select>
                      <Addresses scope={customer?.id?slug+customer.id:undefined} value={deliveryAddress} choose={v=>{setDeliveryAddress(v);setCustomerLat(undefined);setCustomerLng(undefined)}}/>
                      <input
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="Rua, número e complemento"
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
                      />
                      <button
                        type="button"
                        onClick={captureCheckoutGps}
                        className="flex w-full items-center justify-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 py-2 text-xs font-bold text-sky-300 hover:bg-sky-500/20"
                      >
                        <Crosshair className="h-3.5 w-3.5" /> Enviar minha localização GPS p/ Motoboy
                      </button>
                      {gpsNotice && <p className="text-[11px] text-emerald-400">{gpsNotice}</p>}
                    </>
                  )}

                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                    <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-zinc-300">
                      <Tag className="h-3.5 w-3.5 text-orange-400" /> Cupom Promocional
                    </p>
                    <div className="flex gap-2">
                      <input
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        placeholder="Ex.: BEMVINDO10"
                        className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-bold uppercase text-white"
                      />
                      <button
                        type="button"
                        onClick={applyCoupon}
                        className="rounded-lg bg-zinc-800 px-3 py-2 text-xs font-bold text-white hover:bg-orange-600"
                      >
                        Aplicar
                      </button>
                    </div>
                    {appliedCoupon && (
                      <p className="mt-1.5 text-xs font-semibold text-emerald-400">
                        ✓ {appliedCoupon.code}: {appliedCoupon.label} (-
                        {formatBRL(appliedCoupon.discountCents)})
                      </p>
                    )}
                    {couponError && <p className="mt-1.5 text-xs text-red-400">{couponError}</p>}
                  </div>

                  <div>
                    <p className="mb-2 text-xs font-bold text-zinc-400">Forma de Pagamento</p>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'PIX', label: 'Pix (QR Code)' },
                          { id: 'CREDIT_CARD', label: 'Cartão' },
                          { id: 'CASH', label: 'Dinheiro' },
                        ] as const
                      ).map((pm) => (
                        <button
                          key={pm.id}
                          onClick={() => setPaymentMethod(pm.id)}
                          className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                            paymentMethod === pm.id
                              ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                          }`}
                        >
                          {pm.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {paymentMethod === 'CASH' && (
                    <input
                      value={changeForReais}
                      onChange={(e) => setChangeForReais(e.target.value)}
                      placeholder="Troco para quanto? (ex.: 100,00)"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
                    />
                  )}

                  <input
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Observação geral do pedido (opcional)"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-white"
                  />
                </div>
              )}
            </div>

            <div className="safe-actions border-t border-zinc-800 bg-zinc-950/60 p-4">
              <div className="mb-3 space-y-1 text-xs">
                <div className="flex justify-between text-zinc-400">
                  <span>Subtotal</span>
                  <span>{formatBRL(subtotalCents)}</span>
                </div>
                {channel === 'DELIVERY' && (
                  <div className="flex justify-between text-zinc-400">
                    <span>Taxa de entrega</span>
                    <span>
                      {deliveryFeeCents === 0 ? (
                        <strong className="text-emerald-400">GRÁTIS</strong>
                      ) : (
                        formatBRL(deliveryFeeCents)
                      )}
                    </span>
                  </div>
                )}
                {couponDiscountCents > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span>Cupom ({appliedCoupon?.code})</span>
                    <span>-{formatBRL(couponDiscountCents)}</span>
                  </div>
                )}
                {cashbackDiscountCents > 0 && (
                  <div className="flex justify-between text-amber-300">
                    <span>Saldo resgatado</span>
                    <span>-{formatBRL(cashbackDiscountCents)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-1 text-base font-black text-white">
                  <span>Total</span>
                  <span className="text-emerald-400">{formatBRL(totalCents)}</span>
                </div>
              </div>

              {checkoutStep === 'CART' ? (
                <button
                  disabled={cart.length === 0 || menu.tenant.customerPermissions?.customer_delivery === false}
                  onClick={() => setCheckoutStep('CHECKOUT')}
                  className="w-full rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 py-3.5 text-sm font-extrabold text-white transition hover:brightness-110 disabled:opacity-40"
                >
                  {menu.tenant.customerPermissions?.customer_delivery === false ? 'Entrega e retirada indisponíveis' : 'Ir para pagamento'}
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    onClick={() => setCheckoutStep('CART')}
                    className="rounded-xl border border-zinc-700 px-4 py-3 text-xs font-bold text-zinc-300"
                  >
                    Voltar
                  </button>
                  <button
                    disabled={submitting}
                    onClick={submitOrder}
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {submitting ? 'Enviando...' : 'Confirmar Pedido'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
