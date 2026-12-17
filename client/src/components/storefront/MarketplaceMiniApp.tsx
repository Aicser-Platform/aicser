'use client';

/**
 * Curated Multi-Vendor Marketplace Mini App (/tg/m).
 * Unified discovery across verified Aicser shops (1P first, then approved 3P vendors) with
 * automatic per-vendor cart grouping and multi-vendor checkout.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  CheckCircle2,
  ChevronLeft,
  Clock,
  CreditCard,
  ExternalLink,
  Loader2,
  LocateFixed,
  Minus,
  PlayCircle,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import {
  getTelegramWebApp,
  hapticImpact,
  hapticNotify,
  isInsideTelegramWebApp,
  useTelegramBackButton,
  useTelegramMainButton,
} from '@/hooks/useTelegramWebApp';
import { formatMoney } from './StorefrontMiniApp';
import { UiText, useUiText } from '@/lib/i18n/uiText';

type MarketplaceVendor = {
  code: string;
  name: string;
  currency: string;
  delivers: boolean;
  delivery_fee: number;
  free_delivery_over?: number | null;
  delivery_eta?: string | null;
  store_path?: string;
  currencies?: string[];
};

type MarketplaceItem = {
  id: string;
  name: string;
  price: number;
  currency: string;
  unit?: string | null;
  category?: string | null;
  description?: string | null;
  photo_url?: string | null;
  video_url?: string | null;
  in_stock: boolean | null;
  available_qty?: number | null;
  vendor_code: string;
  vendor_name: string;
  vendor_verified?: boolean;
  store_path?: string;
  delivers?: boolean;
  delivery_fee?: number;
  free_delivery_over?: number | null;
  delivery_eta?: string | null;
  alt_price?: number | null;
  alt_currency?: string | null;
};

type MarketCartItem = {
  key: string;
  vendor_code: string;
  vendor_name: string;
  currency: string;
  product_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  currencies?: string[];
};

type MarketQuote = {
  shops: {
    vendor_code: string; vendor_name?: string; pay_currency: string; book_currency: string;
    subtotal_pay: number; shipping_pay: number; total_pay: number;
    eta?: string | null; amount_to_free?: number; currencies?: string[];
  }[];
  by_currency: { currency: string; total: number }[];
  problems: string[];
};

type CheckoutVendorOrder = {
  vendor_code: string;
  vendor_name: string;
  currency: string;
  number: string;
  total: number;
  payment_url?: string | null;
};

export function MarketplaceMiniApp() {
  const uiText = useUiText();
  const t = useTranslations('storefront');
  const [items, setItems] = useState<MarketplaceItem[]>([]);
  const [vendors, setVendors] = useState<MarketplaceVendor[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('relevance');
  const [reason, setReason] = useState<string | null>(null);
  const [vendorCode, setVendorCode] = useState('');
  const [category, setCategory] = useState('');
  const [tab, setTab] = useState<'browse' | 'cart'>('browse');
  const [cart, setCart] = useState<MarketCartItem[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [dropoffTime, setDropoffTime] = useState('ASAP (<24h)');
  const [riderInstruction, setRiderInstruction] = useState('Call me on arrival');
  const [fulfilment, setFulfilment] = useState<'Pickup' | 'Delivery'>('Delivery');
  const [payIn, setPayIn] = useState<Record<string, string>>({});
  const [quote, setQuote] = useState<MarketQuote | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<CheckoutVendorOrder[] | null>(null);
  const [selectedItem, setSelectedItem] = useState<MarketplaceItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '40' });
      if (query.trim()) params.set('q', query.trim());
      if (sort !== 'relevance') params.set('sort', sort);
      if (vendorCode) params.set('vendor_code', vendorCode);
      if (category) params.set('category', category);
      const res = await fetch(`/api/apps/marketplace/products?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      setItems(data.items || []);
      setVendors(data.vendors || []);
      setCategories(data.categories || []);
      setReason(data.reason || null);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [query, vendorCode, category, sort]);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('aicser:market:cart');
      if (raw) setCart(JSON.parse(raw));
    } catch { /* a private window, or an old cart */ }
  }, []);

  useEffect(() => {
    sessionStorage.setItem('aicser:market:cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    // Support direct Telegram Mini App deep links: t.me/AicserMarketBot/shop?startapp=<code>
    const tg = getTelegramWebApp();
    tg?.ready?.();
    tg?.expand?.();
    const startParam = (tg?.initDataUnsafe?.start_param || '').trim();
    if (startParam) {
      const clean = startParam.startsWith('s_') ? startParam.slice(2) : startParam;
      if (/^[a-zA-Z0-9_-]{4,24}$/.test(clean) && clean.toLowerCase() !== 'market') {
        window.location.replace(`/tg/s/${encodeURIComponent(clean)}`);
        return;
      }
    }
    const id = window.setTimeout(() => void load(), 180);
    return () => window.clearTimeout(id);
  }, [load]);

  const add = (p: MarketplaceItem) => {
    hapticImpact('light');
    const key = `${p.vendor_code}::${p.id}`;
    setCart((prev) => {
      const hit = prev.find((x) => x.key === key);
      if (hit) return prev.map((x) => (x.key === key ? { ...x, quantity: x.quantity + 1 } : x));
      const shop = vendors.find((v) => v.code === p.vendor_code);
      return [...prev, { key, vendor_code: p.vendor_code, vendor_name: p.vendor_name, currency: p.currency, product_id: p.id, name: p.name, unit_price: p.price, quantity: 1, currencies: shop?.currencies || [p.currency] }];
    });
  };

  const updateQty = (key: string, delta: number) => {
    hapticImpact('light');
    setCart((prev) => prev.map((x) => (x.key === key ? { ...x, quantity: x.quantity + delta } : x)).filter((x) => x.quantity > 0));
  };

  const groupedCart = useMemo(() => {
    const map = new Map<string, { vendor_name: string; currency: string; items: MarketCartItem[]; subtotal: number }>();
    for (const item of cart) {
      const g = map.get(item.vendor_code) ?? { vendor_name: item.vendor_name, currency: item.currency, items: [], subtotal: 0 };
      g.items.push(item);
      g.subtotal = Math.round((g.subtotal + item.unit_price * item.quantity) * 100) / 100;
      map.set(item.vendor_code, g);
    }
    return Array.from(map.entries());
  }, [cart]);

  const totalCount = useMemo(() => cart.reduce((s, x) => s + x.quantity, 0), [cart]);

  useTelegramBackButton(Boolean(selectedItem) || tab === 'cart' || Boolean(completed), () => {
    if (selectedItem) setSelectedItem(null);
    else if (completed) {
      setCompleted(null);
      setTab('browse');
    } else setTab('browse');
  });

  useTelegramMainButton({
    visible: tab === 'browse' && totalCount > 0 && !completed && !selectedItem,
    text: `${totalCount} · ${t('your_cart')} →`,
    onClick: () => setTab('cart'),
  });

  useEffect(() => {
    if (!cart.length || tab !== 'cart') {
      setQuote(null);
      return;
    }
    const handle = window.setTimeout(() => {
      void fetch('/api/apps/marketplace/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fulfilment,
          lines: cart.map((i) => ({
            vendor_code: i.vendor_code, product_id: i.product_id, product: i.name, quantity: i.quantity,
            pay_currency: payIn[i.vendor_code] || i.currency,
          })),
        }),
      }).then((res) => res.json()).then((data) => {
        setQuote({ shops: data.shops || [], by_currency: data.by_currency || [], problems: data.problems || [] });
      }).catch(() => setQuote(null));
    }, 200);
    return () => window.clearTimeout(handle);
  }, [cart, fulfilment, payIn, tab]);

  const captureGpsPin = () => {
    if (!navigator.geolocation) {
      setCheckoutError('Location sharing is not supported in this browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setCoords({ lat, lng });
        if (!addressLine1.trim()) {
          setAddressLine1(`GPS Pin (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
        }
        setLocating(false);
      },
      () => {
        setCheckoutError('Could not read GPS location. Please type your address or landmark.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const checkout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cart.length || submitting) return;
    setSubmitting(true);
    setCheckoutError(null);
    try {
      const deliveryPrefs = fulfilment === 'Delivery'
        ? [dropoffTime ? `Drop-off: ${dropoffTime}` : null, riderInstruction ? `Rider: ${riderInstruction}` : null].filter(Boolean).join(' · ')
        : undefined;
      const res = await fetch('/api/apps/marketplace/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: cart.map((i) => ({
            vendor_code: i.vendor_code, product_id: i.product_id, product: i.name, quantity: i.quantity,
            pay_currency: payIn[i.vendor_code] || i.currency,
          })),
          fulfilment,
          address_obj: fulfilment === 'Delivery'
            ? {
                line1: addressLine1.trim() || (coords ? `GPS Pin (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})` : ''),
                phone: customerPhone.trim() || undefined,
                lat: coords?.lat,
                lng: coords?.lng,
              }
            : undefined,
          note: deliveryPrefs,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim() || undefined,
          customer_email: customerEmail.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || t('order_failed'));
      setCart([]);
      setCompleted(data.orders || []);
      hapticNotify('success');
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : t('order_failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AicserUi>
      <div className="mx-auto flex min-h-dvh max-w-5xl flex-col bg-background text-foreground">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b bg-background/95 px-4 py-3 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Store className="size-4" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold leading-tight">{t('marketplace_title')}</h1>
              {vendors.length > 0 ? (
                <p className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                  <BadgeCheck className="size-3.5 shrink-0 text-primary" />
                  <span>{vendors.length} {vendors.length === 1 ? 'verified shop' : 'verified shops'}</span>
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild size="sm" variant="outline" className="hidden h-8 rounded-full text-xs sm:inline-flex">
              <a href="/shop">
                <Store className="mr-1.5 size-3.5" />
                <UiText s="Sell on Aicser Market" />
              </a>
            </Button>
            <Button size="sm" variant={tab === 'cart' ? 'default' : 'outline'} onClick={() => { setCompleted(null); setTab(tab === 'cart' ? 'browse' : 'cart'); }} className="h-8 gap-1.5 rounded-full px-3">
              <ShoppingCart className="size-4" />
              <span className="tabular-nums">{totalCount}</span>
            </Button>
          </div>
        </header>

        {completed ? (
          <main className="flex flex-1 flex-col gap-3 p-4">
            <div className="rounded-xl border bg-card p-5 text-center">
              <CheckCircle2 className="mx-auto mb-2 size-10 text-emerald-600" />
              <h2 className="text-base font-semibold">{t('marketplace_orders_placed', { count: completed.length })}</h2>
              <div className="mt-4 space-y-2 text-left">
                {completed.map((o) => (
                  <div key={o.number} className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                    <div>
                      <p className="font-medium">{o.vendor_name} · #{o.number}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">{formatMoney(o.total, o.currency)}</p>
                    </div>
                    {o.payment_url ? (
                      <Button asChild size="sm" className="gap-1">
                        <a href={o.payment_url} target="_blank" rel="noreferrer">
                          <CreditCard className="size-3.5" />
                          {t('pay_now')}
                        </a>
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
              <Button variant="outline" className="mt-4 w-full" onClick={() => { setCompleted(null); setTab('browse'); }}>
                {t('continue_shopping')}
              </Button>
            </div>
          </main>
        ) : tab === 'browse' ? (
          <main className="flex flex-1 flex-col gap-3 p-4 pb-24">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search_placeholder')} className="h-9 w-full pl-9 pr-9" />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label={uiText("Clear search")}
                    className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
              <NativeSelect value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t('sort_label')} size="sm" className="w-36 shrink-0">
                <NativeSelectOption value="relevance">{t('sort_relevance')}</NativeSelectOption>
                <NativeSelectOption value="price_asc">{t('sort_price_low')}</NativeSelectOption>
                <NativeSelectOption value="price_desc">{t('sort_price_high')}</NativeSelectOption>
              </NativeSelect>
            </div>

            {vendors.length > 0 ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <Button size="sm" variant={vendorCode === '' ? 'default' : 'outline'} className="h-7 shrink-0 rounded-full text-xs" onClick={() => setVendorCode('')}>
                  {t('all_vendors')}
                </Button>
                {vendors.map((v) => (
                  <div key={v.code} className="flex shrink-0 items-center gap-0.5">
                    <Button size="sm" variant={vendorCode === v.code ? 'default' : 'outline'} className="h-7 rounded-full text-xs" onClick={() => setVendorCode(v.code)}>
                      {v.name}
                    </Button>
                    {v.store_path ? (
                      <Button asChild size="icon-sm" variant="ghost" className="size-7" title={t('visit_store', { name: v.name })}>
                        <a href={v.store_path} aria-label={t('visit_store', { name: v.name })}>
                          <ExternalLink className="size-3.5" />
                        </a>
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {categories.length > 0 ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <Button size="sm" variant={category === '' ? 'secondary' : 'ghost'} className="h-7 shrink-0 rounded-full text-xs" onClick={() => setCategory('')}>
                  {t('all_categories')}
                </Button>
                {categories.map((c) => (
                  <Button key={c} size="sm" variant={category === c ? 'secondary' : 'ghost'} className="h-7 shrink-0 rounded-full text-xs" onClick={() => setCategory(c)}>
                    {c}
                  </Button>
                ))}
              </div>
            ) : null}

            {loading ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div key={idx} className="flex flex-col overflow-hidden rounded-xl border bg-card">
                    <Skeleton className="aspect-square w-full rounded-none" />
                    <div className="space-y-2 p-3">
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-card/40 px-6 py-14 text-center text-muted-foreground">
                <span className="flex size-12 items-center justify-center rounded-full bg-muted">
                  <ShoppingBag className="size-6 opacity-70" />
                </span>
                <p className="m-0 max-w-xs text-sm">
                  {reason === 'no_listings' ? t('market_no_listings') : reason === 'no_match' ? t('market_no_match', { query }) : t('no_products')}
                </p>
                {reason === 'no_listings' ? (
                  <Button asChild size="sm" variant="outline" className="mt-1 gap-1.5">
                    <a href="/shop">
                      <Store className="size-3.5" />
                      <UiText s="Sell on Aicser Market" />
                    </a>
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {items.map((p) => {
                  const cartKey = `${p.vendor_code}::${p.id}`;
                  const inCart = cart.find((c) => c.key === cartKey);
                  return (
                  <article
                    key={`${p.vendor_code}-${p.id}`}
                    onClick={() => setSelectedItem(p)}
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card transition-all hover:border-primary/40 hover:shadow-sm"
                  >
                    <div className="relative aspect-square w-full overflow-hidden bg-muted/40">
                      {p.photo_url ? (
                        <img src={p.photo_url} alt={p.name} loading="lazy" className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                          <ShoppingBag className="size-8" />
                        </div>
                      )}
                      {p.in_stock === false ? (
                        <span className="absolute right-2 top-2 rounded-md bg-background/90 px-1.5 py-0.5 text-[10px] font-medium">{t('sold_out')}</span>
                      ) : null}
                      {p.store_path ? (
                        <a
                          href={p.store_path}
                          className="absolute bottom-2 left-2 inline-flex max-w-[85%] items-center gap-1 truncate rounded-full bg-background/90 px-2 py-0.5 text-[10px] font-medium text-foreground shadow-sm backdrop-blur hover:bg-background"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <BadgeCheck className="size-3 shrink-0 text-primary" />
                          <span className="truncate">{p.vendor_name}</span>
                        </a>
                      ) : (
                        <Badge variant="secondary" className="absolute bottom-2 left-2 max-w-[85%] truncate text-[10px]">
                          {p.vendor_name}
                        </Badge>
                      )}
                      {p.video_url ? (
                        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-background/85 px-2 py-0.5 text-[10px] font-medium text-foreground backdrop-blur">
                          <PlayCircle className="size-3 text-primary" />
                          <UiText s="Video" />
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-1 flex-col gap-1 p-3">
                      {p.category ? (
                        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{p.category}</span>
                      ) : null}
                      <h3 className="m-0 line-clamp-2 text-sm font-medium leading-snug">{p.name}</h3>
                      {p.description ? (
                        <p className="m-0 line-clamp-2 text-xs text-muted-foreground">{p.description}</p>
                      ) : null}
                      <div className="mt-auto flex items-center justify-between gap-2 pt-2" onClick={(e) => e.stopPropagation()}>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold tabular-nums">{formatMoney(p.price, p.currency)}</span>
                          {p.alt_price != null && p.alt_currency ? (
                            <span className="block text-[11px] text-muted-foreground tabular-nums">{formatMoney(p.alt_price, p.alt_currency)}</span>
                          ) : null}
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {p.in_stock === false ? t('sold_out') : p.delivers ? (p.delivery_fee ? t('delivery_from', { fee: formatMoney(p.delivery_fee, p.currency) }) : t('free_label')) : t('pickup_only')}
                            {p.delivery_eta ? ` · ${p.delivery_eta}` : ''}
                          </span>
                        </span>
                        {inCart ? (
                          <div className="flex items-center gap-1 rounded-lg border bg-background p-0.5">
                            <Button size="icon-xs" variant="ghost" onClick={() => updateQty(cartKey, -1)} aria-label={uiText("Decrease quantity")}>
                              {inCart.quantity <= 1 ? <Trash2 className="size-3" /> : <Minus className="size-3" />}
                            </Button>
                            <span className="w-5 text-center text-xs font-medium tabular-nums">{inCart.quantity}</span>
                            <Button size="icon-xs" variant="ghost" onClick={() => updateQty(cartKey, 1)} aria-label={uiText("Increase quantity")}>
                              <Plus className="size-3" />
                            </Button>
                          </div>
                        ) : (
                          <Button size="icon-sm" disabled={p.in_stock === false} onClick={() => add(p)} aria-label={t('add_to_cart', { name: p.name })}>
                            <Plus className="size-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </article>
                  );
                })}
              </div>
            )}
          </main>
        ) : (
          <main className="flex flex-1 flex-col gap-4 p-4">
            <div className="flex items-center gap-2">
              <Button size="icon-sm" variant="ghost" onClick={() => setTab('browse')} aria-label={t('back')}>
                <ChevronLeft className="size-4" />
              </Button>
              <h2 className="text-base font-semibold">{t('your_cart')}</h2>
            </div>

            {groupedCart.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-center text-muted-foreground">
                <ShoppingCart className="size-8 opacity-50" />
                <p className="text-sm">{t('cart_empty')}</p>
              </div>
            ) : (
              <form onSubmit={checkout} className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
                <div className="flex min-w-0 flex-col gap-4">
                {groupedCart.map(([vcode, grp]) => {
                  const qshop = quote?.shops.find((s) => s.vendor_code === vcode);
                  return (
                  <div key={vcode} className="divide-y rounded-xl border bg-card">
                    <div className="flex items-center justify-between bg-muted/30 px-3.5 py-2.5 text-xs font-semibold">
                      <span className="flex items-center gap-1.5">
                        <BadgeCheck className="size-3.5 text-primary" />
                        {grp.vendor_name}
                      </span>
                      <span className="tabular-nums">{qshop ? formatMoney(qshop.subtotal_pay, qshop.pay_currency) : formatMoney(grp.subtotal, grp.currency)}</span>
                    </div>
                    {(() => {
                      const choices = grp.items[0]?.currencies || [grp.currency];
                      const paying = payIn[vcode] || qshop?.pay_currency || grp.currency;
                      return choices.length > 1 ? (
                        <div className="flex flex-wrap items-center gap-1.5 px-3.5 py-2">
                          <span className="text-[11px] text-muted-foreground"><UiText s="Currency:" /></span>
                          {choices.map((ccy) => (
                            <Button key={ccy} type="button" size="sm" variant={paying === ccy ? 'default' : 'outline'} className="h-7 rounded-full text-xs"
                              onClick={() => setPayIn((prev) => ({ ...prev, [vcode]: ccy }))}>
                              {t('pay_in', { currency: ccy })}
                            </Button>
                          ))}
                        </div>
                      ) : null;
                    })()}
                    {grp.items.map((item) => (
                      <div key={item.key} className="flex items-center justify-between gap-2 p-3.5">
                        <div className="min-w-0 flex-1">
                          <p className="m-0 truncate text-sm font-medium">{item.name}</p>
                          <p className="m-0 text-xs text-muted-foreground tabular-nums">{formatMoney(item.unit_price, item.currency)}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button type="button" size="icon-xs" variant="outline" onClick={() => updateQty(item.key, -1)}>
                            {item.quantity <= 1 ? <Trash2 className="size-3.5" /> : <Minus className="size-3.5" />}
                          </Button>
                          <span className="w-6 text-center text-sm tabular-nums">{item.quantity}</span>
                          <Button type="button" size="icon-xs" variant="outline" onClick={() => updateQty(item.key, 1)}>
                            <Plus className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                  );
                })}

                <div className="space-y-3 rounded-xl border bg-card p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('contact_details')}</p>
                    <div className="flex gap-1.5">
                      <Button type="button" size="sm" variant={fulfilment === 'Delivery' ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => setFulfilment('Delivery')}>{t('delivery')}</Button>
                      <Button type="button" size="sm" variant={fulfilment === 'Pickup' ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => setFulfilment('Pickup')}>{t('pickup')}</Button>
                    </div>
                  </div>
                  <Input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={t('name_placeholder')} className="w-full" />
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <Input
                      required={fulfilment === 'Delivery'}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder={fulfilment === 'Delivery' ? 'Phone number (for rider to call) *' : t('phone_placeholder')}
                      className="w-full"
                    />
                    <Input type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder={t('email_placeholder')} className="w-full" />
                  </div>
                  {fulfilment === 'Delivery' ? (
                    <div className="space-y-2.5 border-t pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-muted-foreground"><UiText s="Location & GPS pin" /></span>
                        <Button type="button" size="sm" variant="outline" onClick={captureGpsPin} disabled={locating} className="h-7 gap-1.5 text-xs">
                          {locating ? <Loader2 className="size-3.5 animate-spin" /> : <LocateFixed className="size-3.5 text-primary" />}
                          {coords ? 'GPS pinned ✓' : 'Pin my location'}
                        </Button>
                      </div>
                      <Input
                        required
                        value={addressLine1}
                        onChange={(e) => setAddressLine1(e.target.value)}
                        placeholder={uiText("Address, building, or landmark (or tap Pin my location)")}
                        className="w-full"
                      />
                      <div className="space-y-1.5">
                        <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                          <Clock className="size-3.5" /> <UiText s="Preferred drop-off time" />
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {['ASAP (<24h)', 'Afternoon (1–5 PM)', 'Evening (5–9 PM)', 'Tomorrow morning'].map((slot) => (
                            <Button
                              key={slot}
                              type="button"
                              size="sm"
                              variant={dropoffTime === slot ? 'secondary' : 'outline'}
                              className="h-7 rounded-full text-xs"
                              onClick={() => setDropoffTime(slot)}
                            >
                              {slot}
                            </Button>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {['Call me on arrival', 'Leave at reception / gate'].map((instr) => (
                          <Button
                            key={instr}
                            type="button"
                            size="sm"
                            variant={riderInstruction === instr ? 'secondary' : 'outline'}
                            className="h-7 rounded-full text-xs"
                            onClick={() => setRiderInstruction(instr)}
                          >
                            {instr}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
                </div>

                <aside className="flex flex-col gap-3 rounded-xl border bg-card p-4 lg:sticky lg:top-20">
                  <h3 className="m-0 text-sm font-semibold"><UiText s="Order summary" /></h3>
                  <div className="space-y-2 border-b pb-3">
                    {quote?.shops.map((s) => (
                      <div key={s.vendor_code} className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>{s.vendor_name ? `${s.vendor_name} · ${t('delivery_fee_label')}` : t('delivery_fee_label')}</span>
                        <span className="tabular-nums">{s.shipping_pay ? formatMoney(s.shipping_pay, s.pay_currency) : t('free_label')}</span>
                      </div>
                    ))}
                  </div>
                  {quote?.by_currency.map((row) => (
                    <div key={row.currency} className="flex items-center justify-between text-base font-semibold">
                      <span>{t('total_label')}</span>
                      <span className="tabular-nums">{formatMoney(row.total, row.currency)}</span>
                    </div>
                  ))}
                  {quote?.problems?.length ? (
                    <p role="alert" className="m-0 text-xs text-destructive">{quote.problems[0]}</p>
                  ) : null}

                  {checkoutError ? (
                    <p role="alert" className="m-0 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                      {checkoutError}
                    </p>
                  ) : null}

                  <Button type="submit" size="lg" disabled={submitting || Boolean(quote?.problems?.length)} className="w-full gap-2">
                    {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
                    {t('place_marketplace_order', { count: groupedCart.length })}
                  </Button>
                  <div className="flex items-center justify-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
                    <ShieldCheck className="size-3.5 shrink-0 text-primary" />
                    <span><UiText s="Verified merchants · Direct payment · Instant receipt" /></span>
                  </div>
                </aside>
              </form>
            )}
          </main>
        )}

        {tab === 'browse' && totalCount > 0 && !completed && !selectedItem && !isInsideTelegramWebApp() ? (
          <div className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-4">
            <Button size="lg" className="pointer-events-auto w-full max-w-md justify-between rounded-full px-5 shadow-xl" onClick={() => setTab('cart')}>
              <span className="flex items-center gap-2 font-medium">
                <ShoppingCart className="size-4" />
                <span>{totalCount} · {t('your_cart')}</span>
              </span>
              <span className="text-xs font-semibold"><UiText s="Checkout →" /></span>
            </Button>
          </div>
        ) : null}

        <Sheet open={Boolean(selectedItem)} onOpenChange={(open) => { if (!open) setSelectedItem(null); }}>
          <SheetContent side="bottom" className="mx-auto max-h-[85vh] w-full max-w-xl overflow-x-hidden overflow-y-auto rounded-t-2xl p-5">
            {selectedItem ? (
              <div className="flex flex-col gap-4 pb-2">
                <SheetHeader className="p-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedItem.category ? (
                      <Badge variant="secondary" className="text-[11px]">{selectedItem.category}</Badge>
                    ) : null}
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <BadgeCheck className="size-3.5 text-primary" />
                      {selectedItem.vendor_name}
                    </span>
                  </div>
                  <SheetTitle className="mt-1 text-left text-lg">{selectedItem.name}</SheetTitle>
                </SheetHeader>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
                  <div className="aspect-square w-full overflow-hidden rounded-xl border bg-muted/40 sm:size-40">
                    {selectedItem.photo_url ? (
                      <img src={selectedItem.photo_url} alt={selectedItem.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                        <ShoppingBag className="size-10" />
                      </div>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div>
                      <span className="text-xl font-bold tabular-nums">{formatMoney(selectedItem.price, selectedItem.currency)}</span>
                      {selectedItem.unit && selectedItem.unit !== 'each' ? (
                        <span className="ml-1.5 text-xs text-muted-foreground">/ {selectedItem.unit}</span>
                      ) : null}
                      {selectedItem.alt_price != null && selectedItem.alt_currency ? (
                        <p className="m-0 text-xs text-muted-foreground tabular-nums">
                          ≈ {formatMoney(selectedItem.alt_price, selectedItem.alt_currency)}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {selectedItem.in_stock === false ? (
                        <Badge variant="destructive" className="text-[11px]">{t('sold_out')}</Badge>
                      ) : (
                        <Badge variant="outline" className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-[11px]">
                          {selectedItem.available_qty != null ? `In stock (${selectedItem.available_qty} left)` : 'In stock'}
                        </Badge>
                      )}
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Truck className="size-3.5" />
                        {selectedItem.delivers ? (selectedItem.delivery_fee ? t('delivery_from', { fee: formatMoney(selectedItem.delivery_fee, selectedItem.currency) }) : t('free_label')) : t('pickup_only')}
                        {selectedItem.delivery_eta ? ` · ${selectedItem.delivery_eta}` : ''}
                      </span>
                    </div>

                    {selectedItem.description ? (
                      <p className="m-0 text-sm leading-relaxed text-muted-foreground">{selectedItem.description}</p>
                    ) : (
                      <p className="m-0 text-xs italic text-muted-foreground/80"><UiText s="Sold directly by" /> {selectedItem.vendor_name}.</p>
                    )}

                    {selectedItem.video_url ? (
                      <a
                        href={selectedItem.video_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                      >
                        <PlayCircle className="size-4" />
                        <UiText s="Watch product video" />
                      </a>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  <ShieldCheck className="size-4 shrink-0 text-primary" />
                  <span><UiText s="Verified Aicser Market merchant · Transparent pricing · Instant order receipt" /></span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {selectedItem.store_path ? (
                    <Button asChild variant="outline" className="flex-1 min-w-[120px]">
                      <a href={selectedItem.store_path}><UiText s="Visit store" /></a>
                    </Button>
                  ) : null}
                  <Button
                    className="flex-1 min-w-[140px]"
                    disabled={selectedItem.in_stock === false}
                    onClick={() => {
                      add(selectedItem);
                      setSelectedItem(null);
                    }}
                  >
                    <Plus className="mr-1.5 size-4" />
                    <UiText s="Add to cart" />
                  </Button>
                </div>
              </div>
            ) : null}
          </SheetContent>
        </Sheet>
      </div>
    </AicserUi>
  );
}
