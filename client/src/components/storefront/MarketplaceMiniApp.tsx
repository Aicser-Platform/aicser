'use client';

/**
 * Curated Multi-Vendor Marketplace Mini App (/tg/m).
 * Unified discovery across verified Aicser shops (1P first, then approved 3P vendors) with
 * automatic per-vendor cart grouping and multi-vendor checkout.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  CreditCard,
  ExternalLink,
  Loader2,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { formatMoney } from './StorefrontMiniApp';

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
  category?: string | null;
  photo_url?: string | null;
  in_stock: boolean | null;
  vendor_code: string;
  vendor_name: string;
  store_path?: string;
  delivers?: boolean;
  delivery_fee?: number;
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
  const [fulfilment, setFulfilment] = useState<'Pickup' | 'Delivery'>('Pickup');
  const [payIn, setPayIn] = useState<Record<string, string>>({});
  const [quote, setQuote] = useState<MarketQuote | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<CheckoutVendorOrder[] | null>(null);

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
    const id = window.setTimeout(() => void load(), 180);
    return () => window.clearTimeout(id);
  }, [load]);

  const add = (p: MarketplaceItem) => {
    const key = `${p.vendor_code}::${p.id}`;
    setCart((prev) => {
      const hit = prev.find((x) => x.key === key);
      if (hit) return prev.map((x) => (x.key === key ? { ...x, quantity: x.quantity + 1 } : x));
      const shop = vendors.find((v) => v.code === p.vendor_code);
      return [...prev, { key, vendor_code: p.vendor_code, vendor_name: p.vendor_name, currency: p.currency, product_id: p.id, name: p.name, unit_price: p.price, quantity: 1, currencies: shop?.currencies || [p.currency] }];
    });
  };

  const updateQty = (key: string, delta: number) => {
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

  const checkout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cart.length || submitting) return;
    setSubmitting(true);
    setCheckoutError(null);
    try {
      const res = await fetch('/api/apps/marketplace/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: cart.map((i) => ({
            vendor_code: i.vendor_code, product_id: i.product_id, product: i.name, quantity: i.quantity,
            pay_currency: payIn[i.vendor_code] || i.currency,
          })),
          fulfilment,
          address_obj: fulfilment === 'Delivery' ? { line1: addressLine1.trim(), phone: customerPhone.trim() || undefined } : undefined,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim() || undefined,
          customer_email: customerEmail.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || t('order_failed'));
      setCart([]);
      setCompleted(data.orders || []);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : t('order_failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AicserUi>
      <div className="mx-auto flex min-h-dvh max-w-lg flex-col bg-background text-foreground">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b bg-background/95 px-4 py-3 backdrop-blur">
          <div className="flex items-center gap-2">
            <Store className="size-5 text-primary" />
            <h1 className="text-base font-semibold">{t('marketplace_title')}</h1>
          </div>
          <Button size="sm" variant={tab === 'cart' ? 'default' : 'outline'} onClick={() => { setCompleted(null); setTab(tab === 'cart' ? 'browse' : 'cart'); }} className="gap-1.5">
            <ShoppingCart className="size-4" />
            <span className="tabular-nums">{totalCount}</span>
          </Button>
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
          <main className="flex flex-1 flex-col gap-3 p-4 pb-20">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search_placeholder')} className="pl-9 pr-8" />
              {query ? (
                <button type="button" onClick={() => setQuery('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
                  <X className="size-4" />
                </button>
              ) : null}
            </div>

            <label className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
              <span className="sr-only">{t('sort_label')}</span>
              <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t('sort_label')}
                className="h-8 rounded-md border bg-background px-2 text-xs text-foreground">
                <option value="relevance">{t('sort_relevance')}</option>
                <option value="price_asc">{t('sort_price_low')}</option>
                <option value="price_desc">{t('sort_price_high')}</option>
              </select>
            </label>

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
              <div className="flex flex-1 items-center justify-center py-12"><Spinner /></div>
            ) : items.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground">
                <ShoppingBag className="size-8 opacity-50" />
                <p className="text-sm">{reason === 'no_listings' ? t('market_no_listings') : reason === 'no_match' ? t('market_no_match', { query }) : t('no_products')}</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {items.map((p) => (
                  <article key={`${p.vendor_code}-${p.id}`} className="flex flex-col overflow-hidden rounded-xl border bg-card">
                    <div className="relative aspect-square w-full bg-muted/40">
                      {p.photo_url ? (
                        <img src={p.photo_url} alt={p.name} loading="lazy" className="h-full w-full object-cover" />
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
                          className="absolute bottom-2 left-2 max-w-[85%] truncate rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {p.vendor_name}
                        </a>
                      ) : (
                        <Badge variant="secondary" className="absolute bottom-2 left-2 max-w-[85%] truncate text-[10px]">
                          {p.vendor_name}
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-1 flex-col gap-1 p-2.5">
                      <h3 className="line-clamp-2 text-sm font-medium">{p.name}</h3>
                      <div className="mt-auto flex items-center justify-between pt-2">
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold tabular-nums">{formatMoney(p.price, p.currency)}</span>
                          {p.alt_price != null && p.alt_currency ? (
                            <span className="block text-[11px] text-muted-foreground tabular-nums">{formatMoney(p.alt_price, p.alt_currency)}</span>
                          ) : null}
                          <span className="block text-[11px] text-muted-foreground">
                            {p.in_stock === false ? t('sold_out') : p.delivers ? (p.delivery_fee ? t('delivery_from', { fee: formatMoney(p.delivery_fee, p.currency) }) : t('free_label')) : t('pickup_only')}
                            {p.delivery_eta ? ` · ${p.delivery_eta}` : ''}
                          </span>
                        </span>
                        <Button size="icon-sm" disabled={p.in_stock === false} onClick={() => add(p)} aria-label={t('add_to_cart', { name: p.name })}>
                          <Plus className="size-4" />
                        </Button>
                      </div>
                    </div>
                  </article>
                ))}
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
              <form onSubmit={checkout} className="flex flex-col gap-4">
                {groupedCart.map(([vcode, grp]) => {
                  const qshop = quote?.shops.find((s) => s.vendor_code === vcode);
                  return (
                  <div key={vcode} className="divide-y rounded-xl border bg-card">
                    <div className="flex items-center justify-between bg-muted/30 px-3 py-2 text-xs font-semibold">
                      <span>{grp.vendor_name}</span>
                      <span className="tabular-nums">{qshop ? formatMoney(qshop.subtotal_pay, qshop.pay_currency) : formatMoney(grp.subtotal, grp.currency)}</span>
                    </div>
                    {(() => {
                      const choices = grp.items[0]?.currencies || [grp.currency];
                      const paying = payIn[vcode] || qshop?.pay_currency || grp.currency;
                      return choices.length > 1 ? (
                        <div className="flex gap-1 px-3 py-2">
                          {choices.map((ccy) => (
                            <Button key={ccy} type="button" size="sm" variant={paying === ccy ? 'default' : 'outline'} className="h-7 text-xs"
                              onClick={() => setPayIn((prev) => ({ ...prev, [vcode]: ccy }))}>
                              {t('pay_in', { currency: ccy })}
                            </Button>
                          ))}
                        </div>
                      ) : null;
                    })()}
                    {grp.items.map((item) => (
                      <div key={item.key} className="flex items-center justify-between gap-2 p-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{item.name}</p>
                          <p className="text-xs text-muted-foreground tabular-nums">{formatMoney(item.unit_price, item.currency)}</p>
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

                <div className="space-y-2 rounded-xl border bg-muted/20 p-3">
                  <p className="text-xs font-medium text-muted-foreground">{t('contact_details')}</p>
                  <Input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={t('name_placeholder')} />
                  <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder={t('phone_placeholder')} />
                  <Input type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder={t('email_placeholder')} />
                  <div className="flex gap-1.5">
                    <Button type="button" size="sm" variant={fulfilment === 'Pickup' ? 'default' : 'outline'} onClick={() => setFulfilment('Pickup')}>{t('pickup')}</Button>
                    <Button type="button" size="sm" variant={fulfilment === 'Delivery' ? 'default' : 'outline'} onClick={() => setFulfilment('Delivery')}>{t('delivery')}</Button>
                  </div>
                  {fulfilment === 'Delivery' ? (
                    <Input required value={addressLine1} onChange={(e) => setAddressLine1(e.target.value)} placeholder={t('delivery_address_placeholder')} />
                  ) : null}
                </div>

                {quote?.shops.map((s) => (
                  <div key={s.vendor_code} className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{s.vendor_name ? `${s.vendor_name} · ${t('delivery_fee_label')}` : t('delivery_fee_label')}</span>
                    <span className="tabular-nums">{s.shipping_pay ? formatMoney(s.shipping_pay, s.pay_currency) : t('free_label')}</span>
                  </div>
                ))}
                {quote?.by_currency.map((row) => (
                  <div key={row.currency} className="flex items-center justify-between text-sm font-semibold">
                    <span>{t('total_label')}</span>
                    <span className="tabular-nums">{formatMoney(row.total, row.currency)}</span>
                  </div>
                ))}
                {quote?.problems?.length ? (
                  <p role="alert" className="text-xs text-destructive">{quote.problems[0]}</p>
                ) : null}

                {checkoutError ? (
                  <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                    {checkoutError}
                  </p>
                ) : null}

                <Button type="submit" size="lg" disabled={submitting || Boolean(quote?.problems?.length)} className="w-full gap-2">
                  {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
                  {t('place_marketplace_order', { count: groupedCart.length })}
                </Button>
              </form>
            )}
          </main>
        )}
      </div>
    </AicserUi>
  );
}
