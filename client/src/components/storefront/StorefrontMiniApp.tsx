'use client';

/**
 * Customer-facing Telegram Mini App & web storefront (/tg/s/[code]).
 * Industry-standard buyer UX:
 * - Automatic Telegram WebApp initData auth + guest web checkout fallback
 * - Structured saved addresses with optional 1-tap GPS pin
 * - Live server-side shipping quote, free-delivery progress bar, and promo code validation
 * - Debounced cart sync for abandoned-cart recovery
 * - Live delivery tracking timeline + buyer-safe cancel / refund requests + 1-tap reorder
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  CheckCircle2,
  ChevronLeft,
  CreditCard,
  ExternalLink,
  Loader2,
  LocateFixed,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  PlayCircle,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import {
  hapticImpact,
  hapticNotify,
  isInsideTelegramWebApp,
  useTelegramBackButton,
  useTelegramMainButton,
} from '@/hooks/useTelegramWebApp';
import { applyStorefrontBrandColor } from '@/lib/storefrontBrand';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export type VariantOption = {
  sku: string;
  label: string;
  price_delta: number;
  stock: number | null;
};

export type StorefrontProduct = {
  id: string;
  name: string;
  price: number;
  alt_price?: number | null;
  alt_currency?: string | null;
  unit: string;
  category?: string | null;
  description?: string | null;
  photo_url?: string | null;
  video_url?: string | null;
  variants?: VariantOption[];
  in_stock: boolean | null;
  left: number | null;
};

export type StorefrontBrand = {
  color: string;
  logo: boolean;
  logo_url?: string | null;
  tagline?: string | null;
};

export type StorefrontInfo = {
  code: string;
  name: string;
  currency: string;
  second_currency?: string | null;
  currencies?: string[];
  fx_rate?: number | null;
  verified?: boolean;
  phone?: string | null;
  delivers: boolean;
  delivery_note?: string | null;
  delivery_fee?: number;
  free_delivery_over?: number | null;
  delivery_eta?: string | null;
  opening_hours?: string | null;
  address?: string | null;
  qr_scheme?: string | null;
  has_qr: boolean;
  online_payments: boolean;
  categories: string[];
  total_products: number;
  bot_url?: string | null;
  brand?: StorefrontBrand | null;
};

export type SavedAddress = {
  label: string;
  recipient?: string | null;
  phone?: string | null;
  line1: string;
  landmark?: string | null;
  lat?: number | null;
  lng?: number | null;
  formatted: string;
};

export type CartItem = {
  key: string;
  product_id: string;
  name: string;
  variant?: string;
  unit_price: number;
  quantity: number;
  photo_url?: string | null;
};

type CheckoutQuote = {
  subtotal: number;
  shipping_fee: number;
  free_delivery_over: number | null;
  amount_to_free: number;
  eta: string | null;
  discount: number;
  promo_code: string | null;
  promo_error: string | null;
  grand_total: number;
  problems: string[];
};

type PlacedOrder = {
  id: string;
  number: string;
  status: string;
  paid: string;
  fulfilment: string;
  subtotal?: number;
  shipping_fee?: number;
  discount_amount?: number;
  total: number;
  ordered_on?: string;
  courier?: string | null;
  tracking_code?: string | null;
  tracking_url?: string | null;
  tracking_status?: string | null;
  refund_status?: string | null;
  lines: Array<{ product_id: string; name: string; quantity: number; price: number; amount: number }>;
  payment_url?: string | null;
};

type CustomerProfile = {
  id: string;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  telegram_id?: string | null;
};

type TgWebApp = {
  initData?: string;
  ready?: () => void;
  expand?: () => void;
};

function getTgWebApp(): TgWebApp | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
}

function getInitData(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('tgWebAppData');
    const fromSdk = getTgWebApp()?.initData;
    return fromHash || fromSdk || null;
  } catch {
    return null;
  }
}

export function formatMoney(amount: number, currency: string): string {
  const cur = (currency || 'USD').toUpperCase();
  if (cur === 'KHR' || cur === 'VND' || cur === 'IDR' || cur === 'LAK') {
    return `${Math.round(amount).toLocaleString()} ${cur}`;
  }
  const formatted = amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return cur === 'USD' ? `$${formatted}` : `${formatted} ${cur}`;
}

export function cartKey(productId: string, variant?: string): string {
  return variant ? `${productId}::${variant}` : productId;
}

async function shopFetch<T>(path: string, init?: RequestInit, sessionToken?: string | null): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
  if (init?.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (sessionToken) headers['X-Shop-Session'] = sessionToken;
  const res = await fetch(`/api/apps/public-shop/${path}`, { ...init, headers, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { detail?: string }).detail || `Request failed (${res.status})`);
  }
  return data as T;
}

const ORDER_STEPS = ['New', 'Accepted', 'Ready', 'Delivered'] as const;

export function StorefrontMiniApp({ code }: { code: string }) {
  const uiText = useUiText();
  const t = useTranslations('storefront');
  const [info, setInfo] = useState<StorefrontInfo | null>(null);
  const [products, setProducts] = useState<StorefrontProduct[]>([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<'shop' | 'cart' | 'orders'>('shop');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [variantModal, setVariantModal] = useState<StorefrontProduct | null>(null);

  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [orders, setOrders] = useState<PlacedOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [fulfilment, setFulfilment] = useState<'Pickup' | 'Delivery'>('Delivery');
  const [dropoffTime, setDropoffTime] = useState('ASAP (<24h)');
  const [riderInstruction, setRiderInstruction] = useState('Call me on arrival');
  const [addrLabel, setAddrLabel] = useState('Home');
  const [addrLine1, setAddrLine1] = useState('');
  const [addrLandmark, setAddrLandmark] = useState('');
  const [addrPhone, setAddrPhone] = useState('');
  const [addrCoords, setAddrCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState('');
  const [quote, setQuote] = useState<CheckoutQuote | null>(null);
  const [note, setNote] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{ order: PlacedOrder; paymentUrl?: string | null } | null>(null);

  const storageKey = `aicser_shop_cart_${code}`;
  const sessionKey = `aicser_shop_sess_${code}`;
  const [detailProduct, setDetailProduct] = useState<StorefrontProduct | null>(null);
  const [displayCurrency, setDisplayCurrency] = useState<string>('');
  const searchTimer = useRef<number | null>(null);
  const cartSyncTimer = useRef<number | null>(null);

  const activeCurrency = displayCurrency || info?.currency || 'USD';
  const showMoney = useCallback(
    (bookAmount: number, explicitAlt?: number | null, explicitAltCcy?: string | null) => {
      const bookCcy = info?.currency || 'USD';
      if (!activeCurrency || activeCurrency === bookCcy) return formatMoney(bookAmount, bookCcy);
      if (explicitAlt != null && explicitAltCcy === activeCurrency) return formatMoney(explicitAlt, activeCurrency);
      if (info?.second_currency === activeCurrency && info.fx_rate && info.fx_rate > 0) {
        return formatMoney(bookAmount / info.fx_rate, activeCurrency);
      }
      return formatMoney(bookAmount, bookCcy);
    },
    [activeCurrency, info?.currency, info?.second_currency, info?.fx_rate],
  );

  useEffect(() => {
    const tg = getTgWebApp();
    tg?.ready?.();
    tg?.expand?.();
    try {
      const savedCart = localStorage.getItem(storageKey);
      if (savedCart) setCart(JSON.parse(savedCart));
      const savedSess = localStorage.getItem(sessionKey);
      if (savedSess) setSessionToken(savedSess);
      const sp = new URLSearchParams(window.location.search);
      const utm: Record<string, string> = {};
      for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const) {
        const v = sp.get(k)?.trim();
        if (v) utm[k] = v.slice(0, 120);
      }
      if (Object.keys(utm).length > 0) {
        sessionStorage.setItem(`aicser.shop.utm.${code}`, JSON.stringify(utm));
      }
    } catch {
      // ignore storage errors
    }
  }, [storageKey, sessionKey]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart, storageKey]);

  // Layer 2 white-label: merchant colour on the page (no Aicser chrome).
  useEffect(() => applyStorefrontBrandColor(info?.brand?.color), [info?.brand?.color]);

  // Load shop info + Telegram initData auth
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    shopFetch<StorefrontInfo>(encodeURIComponent(code))
      .then((data) => {
        if (!active) return;
        setInfo(data);
        setFulfilment(data.delivers ? 'Delivery' : 'Pickup');
        setLoading(false);
      })
      .catch((e) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : t('not_found'));
        setLoading(false);
      });

    const initData = getInitData();
    if (initData) {
      shopFetch<{ session_token: string; customer: CustomerProfile }>(
        `${encodeURIComponent(code)}/session`,
        { method: 'POST', body: JSON.stringify({ init_data: initData }) },
      )
        .then((res) => {
          if (!active) return;
          setSessionToken(res.session_token);
          setCustomer(res.customer);
          if (res.customer.address) setAddrLine1(res.customer.address);
          if (res.customer.phone) setAddrPhone(res.customer.phone);
          try {
            localStorage.setItem(sessionKey, res.session_token);
          } catch {
            // ignore
          }
        })
        .catch(() => {
          // guest checkout still works
        });
    }
    return () => {
      active = false;
    };
  }, [code, sessionKey, t]);

  // Load saved addresses once authenticated
  useEffect(() => {
    if (!sessionToken) return;
    shopFetch<{ addresses: SavedAddress[]; phone?: string | null }>(
      `${encodeURIComponent(code)}/addresses`,
      undefined,
      sessionToken,
    )
      .then((res) => {
        setSavedAddresses(res.addresses || []);
        if (res.phone && !addrPhone) setAddrPhone(res.phone);
        if (res.addresses?.[0] && !addrLine1) {
          const first = res.addresses[0];
          setAddrLabel(first.label);
          setAddrLine1(first.line1);
          setAddrLandmark(first.landmark || '');
          if (first.phone) setAddrPhone(first.phone);
          if (first.lat != null && first.lng != null) setAddrCoords({ lat: first.lat, lng: first.lng });
        }
      })
      .catch(() => undefined);
  }, [code, sessionToken]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load products whenever query or category changes
  const loadProducts = useCallback(
    async (q: string, cat: string, offset = 0, append = false) => {
      if (append) setLoadingMore(true);
      try {
        const params = new URLSearchParams({ limit: '24', offset: String(offset) });
        if (q.trim()) params.set('q', q.trim());
        if (cat) params.set('category', cat);
        const res = await shopFetch<{ items: StorefrontProduct[]; total: number }>(
          `${encodeURIComponent(code)}/products?${params.toString()}`,
        );
        setProducts((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotalProducts(res.total);
      } catch {
        // handled silently
      } finally {
        setLoadingMore(false);
      }
    },
    [code],
  );

  useEffect(() => {
    if (!info) return;
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      void loadProducts(query, category, 0, false);
    }, 180);
    return () => {
      if (searchTimer.current) window.clearTimeout(searchTimer.current);
    };
  }, [info, query, category, loadProducts]);

  const cartCount = useMemo(() => cart.reduce((sum, i) => sum + i.quantity, 0), [cart]);
  const cartSubtotal = useMemo(() => Math.round(cart.reduce((sum, i) => sum + i.unit_price * i.quantity, 0) * 100) / 100, [cart]);

  // Debounced abandoned-cart sync for authenticated sessions
  useEffect(() => {
    if (!sessionToken || !info) return;
    if (cartSyncTimer.current) window.clearTimeout(cartSyncTimer.current);
    cartSyncTimer.current = window.setTimeout(() => {
      void shopFetch(
        `${encodeURIComponent(code)}/cart`,
        {
          method: 'PUT',
          body: JSON.stringify({
            items: cart.map((i) => ({ product_id: i.product_id, name: i.name, quantity: i.quantity, unit_price: i.unit_price })),
            total: cartSubtotal,
          }),
        },
        sessionToken,
      ).catch(() => undefined);
    }, 1200);
    return () => {
      if (cartSyncTimer.current) window.clearTimeout(cartSyncTimer.current);
    };
  }, [cart, cartSubtotal, code, info, sessionToken]);

  // Live server-side checkout quote whenever cart, fulfilment, or promo changes
  useEffect(() => {
    if (!info || !cart.length) {
      setQuote(null);
      return;
    }
    let active = true;
    shopFetch<CheckoutQuote>(`${encodeURIComponent(code)}/quote`, {
      method: 'POST',
      body: JSON.stringify({
        lines: cart.map((i) => ({ product_id: i.product_id, product: i.name, variant: i.variant || undefined, quantity: i.quantity })),
        fulfilment,
        promo_code: appliedPromo || undefined,
      }),
    })
      .then((q) => {
        if (active) setQuote(q);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [appliedPromo, cart, code, fulfilment, info]);

  const loadOrders = useCallback(async () => {
    if (!sessionToken) return;
    setOrdersLoading(true);
    try {
      const res = await shopFetch<{ orders: PlacedOrder[] }>(`${encodeURIComponent(code)}/orders`, undefined, sessionToken);
      setOrders(res.orders || []);
    } catch {
      // ignore
    } finally {
      setOrdersLoading(false);
    }
  }, [code, sessionToken]);

  useEffect(() => {
    if (tab === 'orders') void loadOrders();
  }, [tab, loadOrders]);

  const addToCart = useCallback((product: StorefrontProduct, variant?: VariantOption) => {
    const unitPrice = Math.max(0, Math.round((product.price + (variant?.price_delta ?? 0)) * 100) / 100);
    const key = cartKey(product.id, variant?.label);
    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) return prev.map((i) => (i.key === key ? { ...i, quantity: i.quantity + 1 } : i));
      return [
        ...prev,
        { key, product_id: product.id, name: product.name, variant: variant?.label, unit_price: unitPrice, quantity: 1, photo_url: product.photo_url },
      ];
    });
  }, []);

  const updateQty = useCallback((key: string, delta: number) => {
    setCart((prev) => prev.map((i) => (i.key === key ? { ...i, quantity: i.quantity + delta } : i)).filter((i) => i.quantity > 0));
  }, []);

  const captureGpsPin = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setAddrCoords({ lat: Math.round(pos.coords.latitude * 1e6) / 1e6, lng: Math.round(pos.coords.longitude * 1e6) / 1e6 });
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const applySavedAddress = (a: SavedAddress) => {
    setAddrLabel(a.label);
    setAddrLine1(a.line1);
    setAddrLandmark(a.landmark || '');
    if (a.phone) setAddrPhone(a.phone);
    setAddrCoords(a.lat != null && a.lng != null ? { lat: a.lat, lng: a.lng } : null);
  };

  const grandTotal = quote ? quote.grand_total : cartSubtotal;

  useTelegramBackButton(
    Boolean(detailProduct) || Boolean(variantModal) || Boolean(confirmed) || tab !== 'shop',
    () => {
      if (detailProduct) setDetailProduct(null);
      else if (variantModal) setVariantModal(null);
      else if (confirmed) {
        setConfirmed(null);
        setTab('shop');
      } else setTab('shop');
    },
  );

  useTelegramMainButton({
    visible: tab === 'shop' && !confirmed && cartCount > 0 && !detailProduct && !variantModal,
    text: `${t('view_cart', { count: cartCount })} · ${showMoney(grandTotal)}`,
    onClick: () => setTab('cart'),
  });

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cart.length || submitting) return;
    setCheckoutError(null);
    setSubmitting(true);
    try {
      const combinedNote = [
        fulfilment === 'Delivery' && dropoffTime ? `Drop-off: ${dropoffTime}` : null,
        fulfilment === 'Delivery' && riderInstruction ? `Rider: ${riderInstruction}` : null,
        note.trim() || null,
      ].filter(Boolean).join(' · ') || undefined;
      const payload: Record<string, unknown> = {
        lines: cart.map((i) => ({
          product_id: i.product_id,
          product: i.name,
          variant: i.variant || undefined,
          quantity: i.quantity,
        })),
        fulfilment,
        promo_code: appliedPromo || undefined,
        note: combinedNote,
      };
      if (fulfilment === 'Delivery') {
        payload.address_obj = {
          label: addrLabel || 'Home',
          recipient: customer?.name || guestName.trim() || undefined,
          phone: addrPhone.trim() || undefined,
          line1: addrLine1.trim(),
          landmark: addrLandmark.trim() || undefined,
          lat: addrCoords?.lat,
          lng: addrCoords?.lng,
        };
      }
      if (!sessionToken) {
        payload.customer_name = guestName.trim();
        payload.customer_phone = addrPhone.trim() || undefined;
        payload.customer_email = guestEmail.trim() || undefined;
      }
      try {
        const rawUtm = sessionStorage.getItem(`aicser.shop.utm.${code}`);
        if (rawUtm) {
          const parsedUtm = JSON.parse(rawUtm) as Record<string, string>;
          for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const) {
            if (parsedUtm[k]) payload[k] = parsedUtm[k];
          }
        }
      } catch {
        // ignore storage errors
      }
      const res = await shopFetch<{ order: PlacedOrder; payment_url?: string | null; session_token?: string }>(
        `${encodeURIComponent(code)}/orders`,
        { method: 'POST', body: JSON.stringify(payload) },
        sessionToken,
      );
      if (res.session_token && !sessionToken) {
        setSessionToken(res.session_token);
        try {
          localStorage.setItem(sessionKey, res.session_token);
        } catch {
          // ignore
        }
      }
      setCart([]);
      setAppliedPromo('');
      setPromoInput('');
      setConfirmed({ order: res.order, paymentUrl: res.payment_url });
      hapticNotify('success');
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : t('order_failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelOrRefund = async (orderId: string) => {
    if (!sessionToken || cancellingId) return;
    setCancellingId(orderId);
    try {
      await shopFetch(
        `${encodeURIComponent(code)}/orders/${encodeURIComponent(orderId)}/cancel`,
        { method: 'POST', body: JSON.stringify({ reason: 'Requested from storefront' }) },
        sessionToken,
      );
      await loadOrders();
    } catch {
      // ignore
    } finally {
      setCancellingId(null);
    }
  };

  const handleReorder = (order: PlacedOrder) => {
    setCart(order.lines.map((line) => ({
      key: cartKey(line.product_id),
      product_id: line.product_id,
      name: line.name,
      unit_price: line.price,
      quantity: line.quantity,
    })));
    setConfirmed(null);
    setTab('cart');
  };

  if (loading) {
    return (
      <AicserUi>
        <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background p-6">
          <Spinner />
          <p className="text-sm text-muted-foreground">{t('loading')}</p>
        </main>
      </AicserUi>
    );
  }

  if (error || !info) {
    return (
      <AicserUi>
        <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center">
          <Store className="size-10 text-muted-foreground" />
          <p className="max-w-sm text-sm text-muted-foreground">{error || t('not_found')}</p>
        </main>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div className="mx-auto flex min-h-dvh max-w-5xl flex-col bg-background text-foreground">
        {/* Sticky Header */}
        <header className="sticky top-0 z-20 border-b bg-background/95 px-4 py-3 backdrop-blur">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {info.brand?.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element -- merchant logo from public storefront API
                <img
                  src={info.brand.logo_url}
                  alt=""
                  width={36}
                  height={36}
                  className="size-9 shrink-0 rounded-lg bg-white object-contain ring-1 ring-border"
                />
              ) : (
                <span
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground"
                  aria-hidden
                >
                  {(info.name || '?').trim().slice(0, 2).toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <h1 className="m-0 flex items-center gap-1.5 truncate text-base font-semibold">
                  <span className="truncate">{info.name}</span>
                  {info.verified ? (
                    <BadgeCheck className="size-4 shrink-0 text-primary" aria-label={uiText("Verified merchant")} />
                  ) : null}
                </h1>
                {info.brand?.tagline ? (
                  <p className="m-0 truncate text-xs text-muted-foreground">{info.brand.tagline}</p>
                ) : info.delivery_eta || info.opening_hours || info.address ? (
                  <p className="m-0 truncate text-xs text-muted-foreground">
                    {[info.delivery_eta ? `🚚 ${info.delivery_eta}` : null, info.opening_hours, info.address].filter(Boolean).join(' · ')}
                  </p>
                ) : null}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {info.currencies && info.currencies.length > 1 ? (
                <div className="flex items-center rounded-full border bg-muted/40 p-0.5 text-[11px]" role="group" aria-label={uiText("Display currency")}>
                  {info.currencies.map((ccy) => (
                    <button
                      key={ccy}
                      type="button"
                      onClick={() => setDisplayCurrency(ccy)}
                      className={`rounded-full px-2 py-0.5 font-medium transition-colors ${activeCurrency === ccy ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                    >
                      {ccy}
                    </button>
                  ))}
                </div>
              ) : null}
              {info.bot_url ? (
                <Button asChild size="icon-sm" variant="ghost" title={t('chat_with_shop')}>
                  <a href={info.bot_url} target="_blank" rel="noreferrer" aria-label={t('chat_with_shop')}>
                    <MessageCircle className="size-4" />
                  </a>
                </Button>
              ) : null}
              <Button
                size="icon-sm"
                variant={tab === 'orders' ? 'secondary' : 'ghost'}
                onClick={() => {
                  setConfirmed(null);
                  setTab(tab === 'orders' ? 'shop' : 'orders');
                }}
                aria-label={t('my_orders')}
                title={t('my_orders')}
              >
                <Package className="size-4" />
              </Button>
              <Button
                size="sm"
                variant={tab === 'cart' ? 'default' : 'outline'}
                onClick={() => {
                  setConfirmed(null);
                  setTab(tab === 'cart' ? 'shop' : 'cart');
                }}
                className="gap-1.5"
              >
                <ShoppingCart className="size-4" />
                <span className="tabular-nums">{cartCount}</span>
              </Button>
            </div>
          </div>
        </header>

        {/* Order Confirmation Screen */}
        {confirmed ? (
          <main className="flex flex-1 flex-col gap-4 p-4">
            <div className="rounded-xl border bg-card p-5 text-center">
              <CheckCircle2 className="mx-auto mb-2 size-10 text-emerald-600" />
              <h2 className="text-lg font-semibold">{t('order_confirmed', { number: confirmed.order.number })}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('total_label')}: <strong className="text-foreground">{formatMoney(confirmed.order.total, info.currency)}</strong>
              </p>
              <div className="mt-4 space-y-1.5 border-t pt-3 text-left text-sm">
                {confirmed.order.lines.map((line, i) => (
                  <div key={i} className="flex justify-between gap-2">
                    <span className="truncate">{line.quantity} × {line.name}</span>
                    <span className="shrink-0 tabular-nums">{formatMoney(line.amount, info.currency)}</span>
                  </div>
                ))}
                {(confirmed.order.discount_amount ?? 0) > 0 ? (
                  <div className="flex justify-between text-xs text-emerald-600">
                    <span>{t('discount_label')}</span>
                    <span className="tabular-nums">-{formatMoney(confirmed.order.discount_amount!, info.currency)}</span>
                  </div>
                ) : null}
                {(confirmed.order.shipping_fee ?? 0) > 0 ? (
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{t('delivery_fee_label')}</span>
                    <span className="tabular-nums">{formatMoney(confirmed.order.shipping_fee!, info.currency)}</span>
                  </div>
                ) : null}
              </div>
              {confirmed.paymentUrl ? (
                <Button asChild className="mt-5 w-full gap-2">
                  <a href={confirmed.paymentUrl} target="_blank" rel="noreferrer">
                    <CreditCard className="size-4" />
                    {t('pay_now')}
                  </a>
                </Button>
              ) : info.has_qr ? (
                <div className="mt-5 flex flex-col items-center gap-2 rounded-lg border bg-muted/30 p-3">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('scan_qr', { scheme: info.qr_scheme || 'QR' })}
                  </p>
                  <img
                    src={`/api/apps/public-shop/${encodeURIComponent(code)}/qr`}
                    alt={t('payment_qr')}
                    className="max-h-56 rounded-lg object-contain"
                  />
                </div>
              ) : null}
              <div className="mt-4 flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => { setConfirmed(null); setTab('orders'); }}>
                  {t('my_orders')}
                </Button>
                <Button variant="ghost" className="flex-1" onClick={() => { setConfirmed(null); setTab('shop'); }}>
                  {t('continue_shopping')}
                </Button>
              </div>
            </div>
          </main>
        ) : tab === 'shop' ? (
          /* Catalog Tab */
          <main className="flex flex-1 flex-col gap-3 p-4 pb-24">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('search_placeholder')}
                className="pl-9 pr-9"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label={t('clear_search')}
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </div>

            {info.categories.length > 0 ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <Button
                  size="sm"
                  variant={category === '' ? 'default' : 'outline'}
                  className="h-7 shrink-0 rounded-full px-3 text-xs"
                  onClick={() => setCategory('')}
                >
                  {t('all_categories')}
                </Button>
                {info.categories.map((cat) => (
                  <Button
                    key={cat}
                    size="sm"
                    variant={category === cat ? 'default' : 'outline'}
                    className="h-7 shrink-0 rounded-full px-3 text-xs"
                    onClick={() => setCategory(cat)}
                  >
                    {cat}
                  </Button>
                ))}
              </div>
            ) : null}

            {products.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground">
                <ShoppingBag className="size-8 opacity-50" />
                <p className="text-sm">{t('no_products')}</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {products.map((product) => {
                    const soldOut = product.in_stock === false;
                    const hasVariants = (product.variants?.length ?? 0) > 0;
                    const inCartQty = cart.filter((i) => i.product_id === product.id).reduce((s, i) => s + i.quantity, 0);
                    return (
                      <article
                        key={product.id}
                        onClick={() => setDetailProduct(product)}
                        className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card transition-all hover:border-primary/40 hover:shadow-sm"
                      >
                        <div className="relative aspect-square w-full overflow-hidden bg-muted/40">
                          {product.photo_url ? (
                            <img src={product.photo_url} alt={product.name} loading="lazy" className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]" />
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-muted/70 via-muted/40 to-primary/10 p-4 text-center">
                              <span className="flex size-11 items-center justify-center rounded-xl bg-background/80 text-sm font-bold tracking-tight text-foreground shadow-sm">
                                {(product.name || '?').trim().slice(0, 2).toUpperCase()}
                              </span>
                              {product.category ? (
                                <span className="max-w-full truncate rounded-full bg-background/70 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                  {product.category}
                                </span>
                              ) : null}
                            </div>
                          )}
                          {soldOut ? (
                            <Badge variant="secondary" className="absolute left-2 top-2 text-[10px]">{t('sold_out')}</Badge>
                          ) : product.left !== null && product.left <= 5 ? (
                            <Badge variant="outline" className="absolute left-2 top-2 bg-background/90 text-[10px]">
                              {t('only_left', { count: product.left })}
                            </Badge>
                          ) : null}
                          {product.video_url ? (
                            <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-background/85 px-2 py-0.5 text-[10px] font-medium text-foreground backdrop-blur">
                              <PlayCircle className="size-3 text-primary" />
                              <UiText s="Video" />
                            </span>
                          ) : null}
                          {inCartQty > 0 ? (
                            <Badge className="absolute right-2 top-2 tabular-nums text-[10px]">{inCartQty}</Badge>
                          ) : null}
                        </div>
                        <div className="flex flex-1 flex-col gap-1 p-3">
                          {product.category ? (
                            <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{product.category}</span>
                          ) : null}
                          <h3 className="m-0 line-clamp-2 text-sm font-medium leading-snug">{product.name}</h3>
                          {product.description ? (
                            <p className="m-0 line-clamp-2 text-xs text-muted-foreground">{product.description}</p>
                          ) : null}
                          <div className="mt-auto flex items-center justify-between gap-1 pt-2" onClick={(e) => e.stopPropagation()}>
                            <div className="min-w-0">
                              <span className="block text-sm font-semibold tabular-nums">
                                {showMoney(product.price, product.alt_price, product.alt_currency)}
                              </span>
                              {product.alt_price != null && product.alt_currency && activeCurrency === info.currency ? (
                                <span className="block text-[11px] text-muted-foreground tabular-nums">
                                  ≈ {formatMoney(product.alt_price, product.alt_currency)}
                                </span>
                              ) : null}
                            </div>
                            {!hasVariants && inCartQty > 0 ? (
                              <div className="flex items-center gap-1 rounded-lg border bg-background p-0.5">
                                <Button size="icon-xs" variant="ghost" onClick={() => updateQty(cartKey(product.id), -1)} aria-label={uiText("Decrease quantity")}>
                                  {inCartQty <= 1 ? <Trash2 className="size-3" /> : <Minus className="size-3" />}
                                </Button>
                                <span className="w-5 text-center text-xs font-medium tabular-nums">{inCartQty}</span>
                                <Button size="icon-xs" variant="ghost" onClick={() => updateQty(cartKey(product.id), 1)} aria-label={uiText("Increase quantity")}>
                                  <Plus className="size-3" />
                                </Button>
                              </div>
                            ) : (
                              <Button
                                size="icon-sm"
                                disabled={soldOut}
                                onClick={() => (hasVariants ? setVariantModal(product) : addToCart(product))}
                                aria-label={t('add_to_cart', { name: product.name })}
                              >
                                <Plus className="size-4" />
                              </Button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {products.length < totalProducts ? (
                  <Button
                    variant="outline"
                    disabled={loadingMore}
                    onClick={() => void loadProducts(query, category, products.length, true)}
                    className="mt-2 w-full"
                  >
                    {loadingMore ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                    {t('load_more')}
                  </Button>
                ) : null}
              </>
            )}
          </main>
        ) : tab === 'cart' ? (
          /* Cart & Checkout Tab */
          <main className="flex flex-1 flex-col gap-4 p-4">
            <div className="flex items-center gap-2">
              <Button size="icon-sm" variant="ghost" onClick={() => setTab('shop')} aria-label={t('back')}>
                <ChevronLeft className="size-4" />
              </Button>
              <h2 className="text-base font-semibold">{t('your_cart')}</h2>
            </div>

            {cart.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-center text-muted-foreground">
                <ShoppingCart className="size-8 opacity-50" />
                <p className="text-sm">{t('cart_empty')}</p>
                <Button variant="outline" onClick={() => setTab('shop')}>{t('browse_products')}</Button>
              </div>
            ) : (
              <form onSubmit={handleCheckout} className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
                {/* Left column: Items + Fulfilment + Contact + Note */}
                <div className="flex min-w-0 flex-col gap-4">
                  {/* Free-shipping progress nudge */}
                  {fulfilment === 'Delivery' && quote && quote.amount_to_free > 0 ? (
                    <div className="flex items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs">
                      <Truck className="size-4 shrink-0 text-primary" />
                      <span>{t('add_for_free_delivery', { amount: showMoney(quote.amount_to_free) })}</span>
                    </div>
                  ) : null}

                  {/* Cart items */}
                  <div className="divide-y rounded-xl border bg-card">
                    {cart.map((item) => (
                      <div key={item.key} className="flex items-center justify-between gap-3 p-3.5">
                        <div className="min-w-0 flex-1">
                          <p className="m-0 truncate text-sm font-medium">{item.name}</p>
                          {item.variant ? <p className="m-0 text-xs text-muted-foreground">{item.variant}</p> : null}
                          <p className="m-0 text-xs font-medium text-muted-foreground tabular-nums">
                            {showMoney(item.unit_price)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button type="button" size="icon-xs" variant="outline" onClick={() => updateQty(item.key, -1)} aria-label={t('decrease')}>
                            {item.quantity <= 1 ? <Trash2 className="size-3.5" /> : <Minus className="size-3.5" />}
                          </Button>
                          <span className="w-6 text-center text-sm font-medium tabular-nums">{item.quantity}</span>
                          <Button type="button" size="icon-xs" variant="outline" onClick={() => updateQty(item.key, 1)} aria-label={t('increase')}>
                            <Plus className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Fulfilment + Structured Address + GPS Pin */}
                  {info.delivers ? (
                    <div className="space-y-3 rounded-xl border bg-card p-4">
                      <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><UiText s="Fulfilment" /></p>
                      <div className="grid grid-cols-2 gap-2">
                        <Button type="button" variant={fulfilment === 'Pickup' ? 'default' : 'outline'} onClick={() => setFulfilment('Pickup')}>
                          {t('pickup')}
                        </Button>
                        <Button type="button" variant={fulfilment === 'Delivery' ? 'default' : 'outline'} onClick={() => setFulfilment('Delivery')}>
                          <MapPin className="mr-1.5 size-4" />
                          {t('delivery')}
                        </Button>
                      </div>
                      {fulfilment === 'Delivery' ? (
                        <div className="space-y-2.5 pt-1">
                          {savedAddresses.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {savedAddresses.map((a, idx) => (
                                <Button
                                  key={idx}
                                  type="button"
                                  size="sm"
                                  variant={addrLine1 === a.line1 ? 'secondary' : 'outline'}
                                  className="h-7 rounded-full text-xs"
                                  onClick={() => applySavedAddress(a)}
                                >
                                  {a.label}
                                </Button>
                              ))}
                            </div>
                          ) : null}
                          <Input
                            required
                            value={addrLine1}
                            onChange={(e) => setAddrLine1(e.target.value)}
                            placeholder={t('delivery_address_placeholder')}
                            className="w-full"
                          />
                          <Input
                            value={addrLandmark}
                            onChange={(e) => setAddrLandmark(e.target.value)}
                            placeholder={t('landmark_placeholder')}
                            className="w-full"
                          />
                          <Input
                            required
                            value={addrPhone}
                            onChange={(e) => setAddrPhone(e.target.value)}
                            placeholder={uiText("Phone number (for rider to call) *")}
                            className="w-full"
                          />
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
                          <div className="flex items-center justify-between gap-2">
                            <Button type="button" size="sm" variant="outline" onClick={captureGpsPin} disabled={locating} className="gap-1.5 text-xs">
                              {locating ? <Loader2 className="size-3.5 animate-spin" /> : <LocateFixed className="size-3.5" />}
                              {addrCoords ? t('gps_pinned') : t('share_gps_pin')}
                            </Button>
                            {addrCoords ? (
                              <span className="text-[11px] text-muted-foreground tabular-nums">
                                {addrCoords.lat.toFixed(4)}, {addrCoords.lng.toFixed(4)}
                              </span>
                            ) : null}
                          </div>
                          {info.delivery_note ? <p className="m-0 text-xs text-muted-foreground">{info.delivery_note}</p> : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Guest contact fields when not signed in via Telegram */}
                  {!sessionToken ? (
                    <div className="space-y-2.5 rounded-xl border bg-card p-4">
                      <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('contact_details')}</p>
                      <Input required value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder={t('name_placeholder')} className="w-full" />
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {fulfilment !== 'Delivery' ? (
                          <Input value={addrPhone} onChange={(e) => setAddrPhone(e.target.value)} placeholder={t('phone_placeholder')} className="w-full" />
                        ) : null}
                        <Input type="email" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} placeholder={t('email_placeholder')} className="w-full" />
                      </div>
                    </div>
                  ) : customer?.name ? (
                    <p className="m-0 text-xs text-muted-foreground">{t('ordering_as', { name: customer.name })}</p>
                  ) : null}

                  <div className="rounded-xl border bg-card p-4">
                    <label htmlFor="storefront-order-note" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <UiText s="Order note" />
                    </label>
                    <Input id="storefront-order-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('note_placeholder')} className="w-full" />
                  </div>
                </div>

                {/* Right column: Sticky Order Summary + Promo Code + Trust */}
                <aside className="flex flex-col gap-3.5 rounded-xl border bg-card p-4 lg:sticky lg:top-20">
                  <h3 className="m-0 text-sm font-semibold"><UiText s="Order summary" /></h3>

                  {/* Promo code */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <div className="relative min-w-0 flex-1">
                        <Tag className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          value={promoInput}
                          onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                          placeholder={t('promo_placeholder')}
                          className="w-full pl-8 text-sm"
                        />
                      </div>
                      <Button type="button" variant="outline" className="shrink-0" onClick={() => setAppliedPromo(promoInput.trim())}>
                        {t('apply_promo')}
                      </Button>
                    </div>
                    {quote?.promo_error ? <p className="m-0 text-xs text-destructive">{quote.promo_error}</p> : null}
                  </div>

                  {/* Price breakdown */}
                  <div className="space-y-2 border-t pt-3 text-sm">
                    <div className="flex justify-between text-muted-foreground">
                      <span>{t('subtotal_label')}</span>
                      <span className="tabular-nums">{showMoney(quote?.subtotal ?? cartSubtotal)}</span>
                    </div>
                    {quote && quote.discount > 0 ? (
                      <div className="flex justify-between text-emerald-600">
                        <span>{t('discount_label')} ({quote.promo_code})</span>
                        <span className="tabular-nums">-{showMoney(quote.discount)}</span>
                      </div>
                    ) : null}
                    {fulfilment === 'Delivery' ? (
                      <div className="flex justify-between text-muted-foreground">
                        <span>{t('delivery_fee_label')}</span>
                        <span className="tabular-nums">
                          {quote && quote.shipping_fee === 0 ? t('free_label') : showMoney(quote?.shipping_fee ?? info.delivery_fee ?? 0)}
                        </span>
                      </div>
                    ) : null}
                    <div className="flex justify-between border-t pt-2.5 text-base font-semibold">
                      <span>{t('total_label')}</span>
                      <span className="tabular-nums">{showMoney(grandTotal)}</span>
                    </div>
                    {activeCurrency !== info.currency ? (
                      <p className="m-0 text-right text-[11px] text-muted-foreground tabular-nums">
                        <UiText s="Billed in" /> {formatMoney(grandTotal, info.currency)}
                      </p>
                    ) : null}
                  </div>

                  {checkoutError ? (
                    <p role="alert" className="m-0 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                      {checkoutError}
                    </p>
                  ) : null}

                  <Button type="submit" size="lg" disabled={submitting} className="w-full gap-2">
                    {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
                    {t('place_order', { total: showMoney(grandTotal) })}
                  </Button>

                  <div className="flex items-center justify-center gap-1.5 pt-0.5 text-[11px] text-muted-foreground">
                    <ShieldCheck className="size-3.5 shrink-0 text-primary" />
                    <span><UiText s="Direct to" /> {info.name} · Instant receipt</span>
                  </div>
                </aside>
              </form>
            )}
          </main>
        ) : (
          /* My Orders Tab (with live tracking timeline + self-service cancel/refund) */
          <main className="flex flex-1 flex-col gap-3 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Button size="icon-sm" variant="ghost" onClick={() => setTab('shop')} aria-label={t('back')}>
                  <ChevronLeft className="size-4" />
                </Button>
                <h2 className="text-base font-semibold">{t('my_orders')}</h2>
              </div>
              {sessionToken ? (
                <Button size="icon-sm" variant="ghost" onClick={() => void loadOrders()} aria-label={t('refresh')}>
                  <RefreshCw className={`size-4 ${ordersLoading ? 'animate-spin' : ''}`} />
                </Button>
              ) : null}
            </div>

            {!sessionToken || orders.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground">
                <Package className="size-8 opacity-50" />
                <p className="text-sm">{t('no_orders')}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {orders.map((ord) => {
                  const stepIdx = ORDER_STEPS.indexOf(ord.status as (typeof ORDER_STEPS)[number]);
                  const canCancel = ord.status !== 'Cancelled' && ord.refund_status === 'None';
                  return (
                    <div key={ord.id} className="rounded-xl border bg-card p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">#{ord.number}</span>
                        <div className="flex items-center gap-1.5">
                          <Badge variant={ord.status === 'Delivered' ? 'default' : ord.status === 'Cancelled' ? 'destructive' : 'secondary'}>
                            {ord.status}
                          </Badge>
                          {ord.paid === 'Paid' ? <Badge variant="outline">{t('paid')}</Badge> : null}
                          {ord.refund_status && ord.refund_status !== 'None' ? (
                            <Badge variant="outline">{ord.refund_status}</Badge>
                          ) : null}
                        </div>
                      </div>

                      {/* Visual progress timeline */}
                      {ord.status !== 'Cancelled' && stepIdx >= 0 ? (
                        <div className="mt-2.5 flex items-center gap-1">
                          {ORDER_STEPS.map((st, idx) => (
                            <div key={st} className="flex flex-1 flex-col items-center gap-1">
                              <div className={`h-1.5 w-full rounded-full ${idx <= stepIdx ? 'bg-primary' : 'bg-muted'}`} />
                              <span className="text-[10px] text-muted-foreground">{st}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {/* Courier tracking info */}
                      {ord.tracking_code ? (
                        <div className="mt-2 flex items-center justify-between rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs">
                          <span className="flex items-center gap-1.5 text-muted-foreground">
                            <Truck className="size-3.5" />
                            {ord.courier || 'Delivery'} · {ord.tracking_code} ({ord.tracking_status})
                          </span>
                          {ord.tracking_url ? (
                            <a href={ord.tracking_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                              {t('track')}
                              <ExternalLink className="size-3" />
                            </a>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                        {ord.lines.map((l, idx) => (
                          <div key={idx} className="flex justify-between">
                            <span>{l.quantity} × {l.name}</span>
                            <span className="tabular-nums">{formatMoney(l.amount, info.currency)}</span>
                          </div>
                        ))}
                      </div>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
                        <span className="text-sm font-semibold tabular-nums">{formatMoney(ord.total, info.currency)}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {ord.payment_url ? (
                            <Button asChild size="sm" variant="default">
                              <a href={ord.payment_url} target="_blank" rel="noreferrer">{t('pay_now')}</a>
                            </Button>
                          ) : null}
                          {sessionToken ? (
                            <Button asChild size="sm" variant="ghost" className="gap-1 text-xs">
                              <a
                                href={`/api/apps/public-shop/${encodeURIComponent(code)}/orders/${encodeURIComponent(ord.id)}/receipt?format=html&token=${encodeURIComponent(sessionToken)}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <Receipt className="size-3.5" />
                                {t('receipt')}
                              </a>
                            </Button>
                          ) : null}
                          {canCancel ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={cancellingId === ord.id}
                              onClick={() => void handleCancelOrRefund(ord.id)}
                              className="gap-1 text-xs text-muted-foreground"
                            >
                              <RotateCcw className="size-3" />
                              {ord.status === 'New' && ord.paid !== 'Paid' ? t('cancel_order') : t('request_refund')}
                            </Button>
                          ) : null}
                          <Button size="sm" variant="outline" onClick={() => handleReorder(ord)}>
                            {t('reorder')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </main>
        )}

        {/* Sticky Bottom Cart Bar */}
        {tab === 'shop' && !confirmed && cartCount > 0 && !detailProduct && !variantModal && !isInsideTelegramWebApp() ? (
          <div className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-4">
            <Button size="lg" className="pointer-events-auto w-full max-w-md justify-between rounded-full px-5 shadow-xl" onClick={() => setTab('cart')}>
              <span className="flex items-center gap-2 font-medium">
                <ShoppingCart className="size-4" />
                {t('view_cart', { count: cartCount })}
              </span>
              <span className="font-semibold tabular-nums">{showMoney(grandTotal)}</span>
            </Button>
          </div>
        ) : null}

        {/* Product Detail Sheet */}
        <Sheet open={Boolean(detailProduct)} onOpenChange={(open) => { if (!open) setDetailProduct(null); }}>
          <SheetContent side="bottom" className="mx-auto max-h-[85vh] w-full max-w-xl overflow-x-hidden overflow-y-auto rounded-t-2xl p-5">
            {detailProduct ? (
              <div className="flex flex-col gap-4 pb-2">
                <SheetHeader className="p-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {detailProduct.category ? (
                      <Badge variant="secondary" className="text-[11px]">{detailProduct.category}</Badge>
                    ) : null}
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      {info.verified ? <BadgeCheck className="size-3.5 text-primary" /> : null}
                      {info.name}
                    </span>
                  </div>
                  <SheetTitle className="mt-1 text-left text-lg">{detailProduct.name}</SheetTitle>
                </SheetHeader>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
                  <div className="aspect-square w-full overflow-hidden rounded-xl border bg-muted/40 sm:size-40">
                    {detailProduct.photo_url ? (
                      <img src={detailProduct.photo_url} alt={detailProduct.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                        <ShoppingBag className="size-10" />
                      </div>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div>
                      <span className="text-xl font-bold tabular-nums">
                        {showMoney(detailProduct.price, detailProduct.alt_price, detailProduct.alt_currency)}
                      </span>
                      {detailProduct.unit && detailProduct.unit !== 'each' ? (
                        <span className="ml-1.5 text-xs text-muted-foreground">/ {detailProduct.unit}</span>
                      ) : null}
                      {detailProduct.alt_price != null && detailProduct.alt_currency && activeCurrency === info.currency ? (
                        <p className="m-0 text-xs text-muted-foreground tabular-nums">
                          ≈ {formatMoney(detailProduct.alt_price, detailProduct.alt_currency)}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {detailProduct.in_stock === false ? (
                        <Badge variant="destructive" className="text-[11px]">{t('sold_out')}</Badge>
                      ) : (
                        <Badge variant="outline" className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-[11px]">
                          {detailProduct.left !== null ? `${detailProduct.left} in stock` : 'In stock'}
                        </Badge>
                      )}
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Truck className="size-3.5" />
                        {info.delivers ? (info.delivery_fee ? `Delivery ${showMoney(info.delivery_fee)}` : t('free_label')) : t('pickup')}
                        {info.delivery_eta ? ` · ${info.delivery_eta}` : ''}
                      </span>
                    </div>

                    {detailProduct.description ? (
                      <p className="m-0 text-sm leading-relaxed text-muted-foreground">{detailProduct.description}</p>
                    ) : (
                      <p className="m-0 text-xs italic text-muted-foreground/80"><UiText s="Sold directly by" /> {info.name}.</p>
                    )}

                    {detailProduct.video_url ? (
                      <a
                        href={detailProduct.video_url}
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
                  <span><UiText s="Direct order to" /> {info.name} · Transparent pricing · Instant receipt</span>
                </div>

                <Button
                  size="lg"
                  className="w-full"
                  disabled={detailProduct.in_stock === false}
                  onClick={() => {
                    const p = detailProduct;
                    setDetailProduct(null);
                    if ((p.variants?.length ?? 0) > 0) setVariantModal(p);
                    else addToCart(p);
                  }}
                >
                  <Plus className="mr-1.5 size-4" />
                  <UiText s="Add to cart" />
                </Button>
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {/* Variant Picker Sheet */}
        {variantModal ? (
          <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={variantModal.name}>
            <div className="w-full max-w-lg rounded-t-2xl bg-background p-4 shadow-xl sm:rounded-2xl">
              <div className="flex items-center justify-between gap-2 pb-3">
                <h3 className="text-base font-semibold">{variantModal.name}</h3>
                <Button size="icon-sm" variant="ghost" onClick={() => setVariantModal(null)} aria-label={t('close')}>
                  <X className="size-4" />
                </Button>
              </div>
              <div className="space-y-2">
                {(variantModal.variants || []).map((v) => {
                  const price = Math.max(0, Math.round((variantModal.price + v.price_delta) * 100) / 100);
                  const out = v.stock !== null && v.stock <= 0;
                  return (
                    <button
                      key={v.sku}
                      type="button"
                      disabled={out}
                      onClick={() => {
                        addToCart(variantModal, v);
                        setVariantModal(null);
                      }}
                      className="flex w-full items-center justify-between rounded-xl border p-3 text-left transition-colors hover:bg-muted/50 disabled:opacity-50"
                    >
                      <span className="text-sm font-medium">{v.label}</span>
                      <span className="text-sm font-semibold tabular-nums">
                        {out ? t('sold_out') : formatMoney(price, info.currency)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </AicserUi>
  );
}
