'use client';

/**
 * Aicser Market Mini App (/tg/m): browse and buy from every verified shop in one place, with the single-store Mini
 * App's parts (/tg/s/<code>) so both look and behave alike.
 * - Home: search + sort sheet, shop cards, category bubbles (first product photo), the product grid (photo-less
 *   products too, after the rest), product detail sheet with options and the shop's "Visit shop" link.
 * - Shops: every verified shop with logo, product count and delivery/pickup.
 * - Cart: one group per shop, each with its own delivery/pickup choice and honest fee line from /quote; one checkout
 *   form; one "Place order" that places one order per shop and shows how to pay each of them.
 * - Orders: the buyer's orders from every shop (live status), signed in with Telegram (verified on the server) or by
 *   the per-shop tokens this device got at checkout. Never a fake empty list.
 * Deep links: t.me/<market bot>/shop?startapp=<code> opens that shop's own store; /tg/m?shop=<code> opens the Market
 * filtered to it.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  BadgeCheck,
  Check,
  ChevronRight,
  CreditCard,
  Home,
  Loader2,
  LocateFixed,
  MapPin,
  MessageCircle,
  Package,
  QrCode,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Input } from '@/components/aicser-ui/input';
import { Sheet, SheetContent, SheetTitle } from '@/components/aicser-ui/sheet';
import {
  hapticImpact,
  hapticNotify,
  isInsideTelegramWebApp,
  useTelegramBackButton,
  useTelegramMainButton,
} from '@/hooks/useTelegramWebApp';
import { cn } from '@/lib/ui/utils';
import { ProductDetailSheet } from './ProductDetailSheet';
import { DROPOFF_SLOTS, RIDER_INSTRUCTIONS } from './StorefrontCheckout';
import { StorefrontOrders } from './StorefrontOrders';
import {
  ACCENT_TEXT,
  BottomNav,
  CARD,
  CartBar,
  CategoryRail,
  chipClass,
  currencyMoney,
  EmptyState,
  GRID,
  ICON_BTN,
  PRIMARY_BTN,
  ProductCard,
  ProductGridSkeleton,
  ProductImage,
  QtyStepper,
  ScreenHeader,
  SearchField,
  SECONDARY_BTN,
  SectionTitle,
  SHELL,
  ShopAvatar,
  StoreHeader,
  TINT,
  type NavItem,
} from './StorefrontParts';
import {
  contentBottomPadding,
  forgetShopTokens,
  formatMoney,
  getInitData,
  getStartParam,
  isAuthError,
  mergeOrders,
  readShopTokens,
  rememberShopToken,
  shopFetch,
  storeCodeFromStartParam,
  unitPrice,
  waitForTelegramSdk,
  type DeliveryFeeStatus,
  type PlacedOrder,
  type StorefrontInfo,
  type StorefrontProduct,
  type VariantOption,
} from './storefrontLib';
import {
  cartTotalsLabel,
  groupCartByShop,
  isMarketSort,
  MARKET_SORTS,
  marketCartKey,
  readKnownShops,
  rememberKnownShops,
  shopFeeStatus,
  shopFromSearch,
  type KnownShop,
  type MarketCartItem,
  type MarketItem,
  type MarketPlacedOrder,
  type MarketQuote,
  type MarketSort,
  type MarketVendor,
} from './marketplaceLib';
import { useTelegramColorScheme } from './useTelegramColorScheme';
import { plainError } from '@/lib/ui/plainError';

type MarketTab = 'home' | 'shops' | 'cart' | 'orders';
type Fulfilment = 'Pickup' | 'Delivery';
type MarketSessionCustomer = { name?: string | null; phone?: string | null; email?: string | null; address?: string | null };

const CART_KEY = 'aicser_market_cart';
const PAGE = 40;
const FIELD = 'h-12 w-full rounded-xl text-[15px]';
const SECTION_LABEL = 'm-0 mb-3 flex items-center gap-2 text-[15px] font-bold leading-5';

async function marketFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
  if (init?.body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/apps/marketplace/${path}`, { ...init, headers, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = (data as { detail?: unknown }).detail;
    throw new Error(typeof detail === 'string' ? detail : `Request failed (${res.status})`);
  }
  return data as T;
}

/** A marketplace listing in the storefront's product shape, so it renders with the same card and sheet. */
function toProduct(p: MarketItem): StorefrontProduct {
  return {
    id: p.id,
    name: p.name,
    price: p.price,
    alt_price: p.alt_price ?? null,
    alt_currency: p.alt_currency ?? null,
    unit: p.unit || 'each',
    category: p.category ?? null,
    description: p.description ?? null,
    photo_url: p.photo_url ?? null,
    video_url: p.video_url ?? null,
    variants: p.variants ?? [],
    in_stock: p.in_stock,
    left: p.left ?? null,
  };
}

/** What the detail sheet needs to know about the shop selling a listing. */
function shopInfoFor(item: MarketItem, vendor: MarketVendor | undefined): StorefrontInfo {
  return {
    code: item.vendor_code,
    name: item.vendor_name,
    currency: item.currency,
    verified: item.vendor_verified ?? true,
    delivers: vendor?.delivers ?? Boolean(item.delivers),
    delivery_fee: vendor?.delivery_fee ?? item.delivery_fee ?? 0,
    delivery_fee_status: vendor?.delivery_fee_status ?? item.delivery_fee_status ?? null,
    free_delivery_over: vendor?.free_delivery_over ?? item.free_delivery_over ?? null,
    delivery_eta: vendor?.delivery_eta ?? item.delivery_eta ?? null,
    has_qr: Boolean(vendor?.has_qr),
    online_payments: Boolean(vendor?.online_payments),
    categories: [],
    total_products: vendor?.products ?? 0,
  };
}

export function MarketplaceMiniApp() {
  const t = useTranslations('storefront');
  useTelegramColorScheme();

  // ── Browse ──
  const [items, setItems] = useState<MarketItem[]>([]);
  const [total, setTotal] = useState(0);
  const [vendorMap, setVendorMap] = useState<Record<string, MarketVendor>>({});
  const [vendorOrder, setVendorOrder] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [categoryImages, setCategoryImages] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [marketBotUrl, setMarketBotUrl] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<MarketSort>('relevance');
  const [sortOpen, setSortOpen] = useState(false);
  const [vendorCode, setVendorCode] = useState('');
  const [category, setCategory] = useState('');
  const [tab, setTab] = useState<MarketTab>('home');
  const [selected, setSelected] = useState<MarketItem | null>(null);
  const [redirecting, setRedirecting] = useState(false);
  const [ready, setReady] = useState(false);

  // ── Cart & checkout ──
  const [cart, setCart] = useState<MarketCartItem[]>([]);
  const [cartStep, setCartStep] = useState<'cart' | 'checkout'>('cart');
  const [fulfilmentBy, setFulfilmentBy] = useState<Record<string, Fulfilment>>({});
  const [payIn, setPayIn] = useState<Record<string, string>>({});
  const [quote, setQuote] = useState<MarketQuote | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [addrLine1, setAddrLine1] = useState('');
  const [addrLandmark, setAddrLandmark] = useState('');
  const [addrCoords, setAddrCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [dropoffTime, setDropoffTime] = useState<string>(DROPOFF_SLOTS[0][0]);
  const [riderInstruction, setRiderInstruction] = useState<string>(RIDER_INSTRUCTIONS[0][0]);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{ orders: MarketPlacedOrder[]; telegramVerified: boolean } | null>(null);

  // ── Buyer & orders ──
  const [tgAuth, setTgAuth] = useState<'idle' | 'pending' | 'ok' | 'failed' | 'none'>('idle');
  const [signedInName, setSignedInName] = useState<string | null>(null);
  const [knownShops, setKnownShops] = useState<KnownShop[]>([]);
  const [tokenVersion, setTokenVersion] = useState(0);
  const [orders, setOrders] = useState<PlacedOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState<'auth' | 'network' | 'partial' | null>(null);
  const [ordersUpdatedAt, setOrdersUpdatedAt] = useState<number | null>(null);
  const [orderOwners, setOrderOwners] = useState<Record<string, { code: string; token: string }>>({});
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Only the newest products request may fill the grid (a slow earlier search must not overwrite a newer one).
  const loadSeq = useRef(0);
  const vendors = useMemo(() => vendorOrder.map((c) => vendorMap[c]).filter(Boolean), [vendorOrder, vendorMap]);

  // ── Start: deep links, cart, known shops, Telegram sign-in ──
  useEffect(() => {
    let active = true;
    // Keep Telegram's initData for this visit before any link to a store loads a page without it.
    getInitData();
    const follow = (): boolean => {
      const code = storeCodeFromStartParam(getStartParam());
      if (!code) return false;
      setRedirecting(true);
      window.location.replace(`/tg/s/${encodeURIComponent(code)}`);
      return true;
    };
    if (follow()) return;
    try {
      const sp = new URLSearchParams(window.location.search);
      const shop = shopFromSearch(window.location.search);
      if (shop) setVendorCode(shop);
      if (sp.get('tab') === 'orders') setTab('orders');
      const s = sp.get('sort');
      if (isMarketSort(s)) setSort(s);
      const raw = window.localStorage.getItem(CART_KEY) || window.sessionStorage.getItem('aicser:market:cart');
      if (raw) {
        const parsed = JSON.parse(raw) as MarketCartItem[];
        if (Array.isArray(parsed)) setCart(parsed.filter((x) => x && typeof x.key === 'string' && x.quantity > 0));
      }
    } catch {
      // a private window, or an old cart
    }
    setKnownShops(readKnownShops());
    setReady(true);
    void waitForTelegramSdk().then((tg) => {
      if (!active) return;
      tg?.ready?.();
      tg?.expand?.();
      getInitData();
      follow();
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch {
      // storage unavailable: the cart lives for this visit only
    }
  }, [cart, ready]);

  const signInWithTelegram = useCallback(async (): Promise<boolean> => {
    let initData = getInitData();
    if (!initData) {
      await waitForTelegramSdk(1500);
      initData = getInitData();
    }
    if (!initData) {
      setTgAuth('none');
      return false;
    }
    setTgAuth('pending');
    try {
      const res = await marketFetch<{
        customer: MarketSessionCustomer & { username?: string | null };
        sessions: Array<{ vendor_code: string; vendor_name: string; currency: string; logo_url?: string | null; session_token: string }>;
      }>('session', { method: 'POST', body: JSON.stringify({ init_data: initData }) });
      for (const s of res.sessions) rememberShopToken(s.vendor_code, s.session_token);
      if (res.sessions.length > 0) {
        setKnownShops(rememberKnownShops(res.sessions.map((s) => ({ code: s.vendor_code, name: s.vendor_name, currency: s.currency, logo_url: s.logo_url }))));
      }
      setTokenVersion((v) => v + 1);
      const c = res.customer || {};
      setSignedInName(c.name || c.username || null);
      if (c.name) setCustomerName((prev) => prev || c.name || '');
      if (c.phone) setCustomerPhone((prev) => prev || c.phone || '');
      if (c.email) setCustomerEmail((prev) => prev || c.email || '');
      if (c.address) setAddrLine1((prev) => prev || c.address || '');
      setTgAuth('ok');
      return true;
    } catch {
      // Checkout still works as a guest; Orders offers to try again.
      setTgAuth('failed');
      return false;
    }
  }, []);

  useEffect(() => {
    if (!ready || redirecting) return;
    void signInWithTelegram();
  }, [ready, redirecting, signInWithTelegram]);

  // ── Products ──
  const load = useCallback(
    async (offset = 0) => {
      const seq = ++loadSeq.current;
      if (offset > 0) setLoadingMore(true);
      else setLoading(true);
      try {
        const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
        if (query.trim()) params.set('q', query.trim());
        if (sort !== 'relevance') params.set('sort', sort);
        if (vendorCode) params.set('vendor_code', vendorCode);
        if (category) params.set('category', category);
        const data = await marketFetch<{
          items: MarketItem[];
          total: number;
          vendors: MarketVendor[];
          categories: string[];
          category_images?: Record<string, string>;
          reason?: string | null;
          market_bot_url?: string | null;
        }>(`products?${params.toString()}`);
        if (seq !== loadSeq.current) return;
        setItems((prev) => (offset > 0 ? [...prev, ...(data.items || [])] : data.items || []));
        setTotal(data.total || 0);
        setCategories(data.categories || []);
        setCategoryImages((prev) => ({ ...prev, ...(data.category_images || {}) }));
        setReason(data.reason || null);
        setMarketBotUrl(data.market_bot_url || null);
        // Shops seen on any page stay on the shop row (a search narrows the products, not the shops you can pick).
        const list = data.vendors || [];
        setVendorMap((prev) => {
          const next = { ...prev };
          // A search counts only its matches: keep the shop's full product count from an unfiltered load.
          const narrowed = Boolean(query.trim() || category);
          for (const v of list) next[v.code] = { ...prev[v.code], ...v, products: narrowed && prev[v.code] ? prev[v.code].products : v.products };
          return next;
        });
        setVendorOrder((prev) => [...prev, ...list.map((v) => v.code).filter((c) => !prev.includes(c))]);
        setLoadError(false);
      } catch {
        if (seq === loadSeq.current && offset === 0) setLoadError(true);
      } finally {
        if (seq === loadSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [query, sort, vendorCode, category],
  );

  useEffect(() => {
    if (!ready || redirecting) return;
    const id = window.setTimeout(() => void load(0), 180);
    return () => window.clearTimeout(id);
  }, [load, ready, redirecting]);

  // ── Cart ──
  const addToCart = (p: MarketItem, variant?: VariantOption, quantity = 1) => {
    hapticImpact('light');
    const key = marketCartKey(p.vendor_code, p.id, variant?.label);
    const vendor = vendorMap[p.vendor_code];
    setCart((prev) => {
      const hit = prev.find((x) => x.key === key);
      if (hit) return prev.map((x) => (x.key === key ? { ...x, quantity: x.quantity + quantity } : x));
      return [
        ...prev,
        {
          key,
          vendor_code: p.vendor_code,
          vendor_name: p.vendor_name,
          currency: p.currency,
          product_id: p.id,
          name: p.name,
          variant: variant?.label,
          unit_price: unitPrice(p, variant),
          quantity,
          currencies: vendor?.currencies || [p.currency],
          photo_url: p.photo_url ?? null,
        },
      ];
    });
  };

  const updateQty = (key: string, delta: number) => {
    hapticImpact('light');
    setCart((prev) => prev.map((x) => (x.key === key ? { ...x, quantity: x.quantity + delta } : x)).filter((x) => x.quantity > 0));
  };

  const groups = useMemo(() => groupCartByShop(cart), [cart]);
  const cartCount = useMemo(() => cart.reduce((s, x) => s + x.quantity, 0), [cart]);
  const qtyByKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of cart) {
      const base = marketCartKey(i.vendor_code, i.product_id);
      m.set(base, (m.get(base) ?? 0) + i.quantity);
    }
    return m;
  }, [cart]);
  const fulfilmentFor = useCallback(
    (code: string): Fulfilment => {
      const v = vendorMap[code];
      if (v && !v.delivers) return 'Pickup';
      return fulfilmentBy[code] ?? (v?.delivers ? 'Delivery' : 'Pickup');
    },
    [fulfilmentBy, vendorMap],
  );
  const anyDelivery = groups.some((g) => fulfilmentFor(g.code) === 'Delivery');

  const cartLines = useCallback(
    () =>
      cart.map((i) => ({
        vendor_code: i.vendor_code,
        product_id: i.product_id,
        product: i.name,
        variant: i.variant || undefined,
        quantity: i.quantity,
        pay_currency: payIn[i.vendor_code] || i.currency,
      })),
    [cart, payIn],
  );
  const fulfilmentPayload = useMemo(() => Object.fromEntries(groups.map((g) => [g.code, fulfilmentFor(g.code)])), [groups, fulfilmentFor]);

  // Live per-shop quote while the cart or checkout is open.
  useEffect(() => {
    if (!cart.length || tab !== 'cart') {
      setQuote(null);
      return;
    }
    let active = true;
    const handle = window.setTimeout(() => {
      marketFetch<MarketQuote>('quote', {
        method: 'POST',
        body: JSON.stringify({ lines: cartLines(), fulfilment: 'Pickup', fulfilment_by_shop: fulfilmentPayload }),
      })
        .then((data) => {
          if (active) setQuote({ shops: data.shops || [], by_currency: data.by_currency || [], problems: data.problems || [] });
        })
        .catch(() => {
          if (active) setQuote(null);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(handle);
    };
  }, [cart, cartLines, fulfilmentPayload, tab]);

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

  // ── Orders across shops ──
  const shopMeta = useCallback(
    (code: string): KnownShop | undefined => {
      const v = vendorMap[code];
      if (v) return { code, name: v.name, currency: v.currency, logo_url: v.logo_url };
      return knownShops.find((s) => s.code === code);
    },
    [knownShops, vendorMap],
  );
  // tokenVersion changes whenever this device's tokens do (sign-in, checkout, a refused token): read them again.
  const tokenShops = useMemo(() => {
    const codes = new Set<string>([...knownShops.map((s) => s.code), ...vendorOrder]);
    return [...codes].map((code) => ({ code, tokens: ready ? readShopTokens(code) : [] })).filter((s) => s.tokens.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knownShops, vendorOrder, tokenVersion, ready]);
  const hasTokens = tokenShops.length > 0;

  const loadOrders = useCallback(async () => {
    if (tokenShops.length === 0) {
      setOrdersError((prev) => (prev === 'auth' ? 'auth' : null));
      return;
    }
    setOrdersLoading(true);
    const jobs = tokenShops.flatMap((s) => s.tokens.map((tok) => ({ code: s.code, tok })));
    const results = await Promise.allSettled(
      jobs.map((j) => shopFetch<{ orders: PlacedOrder[] }>(`${encodeURIComponent(j.code)}/orders`, undefined, j.tok)),
    );
    const lists: PlacedOrder[][] = [];
    const owners: Record<string, { code: string; token: string }> = {};
    const refused = new Map<string, string[]>();
    let unreachable = false;
    results.forEach((r, i) => {
      const { code, tok } = jobs[i];
      if (r.status === 'fulfilled') {
        const meta = shopMeta(code);
        const list = (r.value.orders || []).map((o) => ({
          ...o,
          shop_code: code,
          shop_name: meta?.name || code,
          shop_logo_url: meta?.logo_url ?? null,
          currency: meta?.currency || 'USD',
        }));
        lists.push(list);
        for (const o of list) if (!(o.id in owners)) owners[o.id] = { code, token: tok };
      } else if (isAuthError(r.reason)) refused.set(code, [...(refused.get(code) || []), tok]);
      else unreachable = true;
    });
    if (lists.length > 0) {
      setOrders(mergeOrders(lists));
      setOrderOwners(owners);
      setOrdersUpdatedAt(Date.now());
      setOrdersError(refused.size > 0 || unreachable ? 'partial' : null);
    } else {
      setOrdersError(unreachable ? 'network' : 'auth');
    }
    if (refused.size > 0) {
      refused.forEach((toks, code) => forgetShopTokens(code, toks));
      setTokenVersion((v) => v + 1);
    }
    setOrdersLoading(false);
  }, [shopMeta, tokenShops]);

  // Live status: load when Orders opens, when the app comes back to the front, and every 30 s.
  useEffect(() => {
    if (tab !== 'orders') return;
    void loadOrders();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadOrders();
    };
    document.addEventListener('visibilitychange', onVisible);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadOrders();
    }, 30_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(id);
    };
  }, [tab, loadOrders]);

  const retryOrders = async () => {
    setOrdersError(null);
    if (tgAuth !== 'ok' && getInitData()) await signInWithTelegram();
    else void loadOrders();
  };

  const cancelOrder = async (orderId: string) => {
    const owner = orderOwners[orderId];
    if (!owner || cancellingId) return;
    setCancellingId(orderId);
    try {
      await shopFetch(
        `${encodeURIComponent(owner.code)}/orders/${encodeURIComponent(orderId)}/cancel`,
        { method: 'POST', body: JSON.stringify({ reason: 'Requested from Aicser Market' }) },
        owner.token,
      );
      await loadOrders();
    } catch {
      // the list shows the order's real status on the next load
    } finally {
      setCancellingId(null);
    }
  };

  const reorder = (order: PlacedOrder) => {
    const code = order.shop_code || orderOwners[order.id]?.code;
    if (!code) return;
    const meta = shopMeta(code);
    setCart((prev) => {
      const next = [...prev];
      for (const line of order.lines) {
        const key = marketCartKey(code, line.product_id);
        const hit = next.find((x) => x.key === key);
        if (hit) hit.quantity += line.quantity;
        else
          next.push({
            key,
            vendor_code: code,
            vendor_name: meta?.name || order.shop_name || code,
            currency: meta?.currency || order.currency || 'USD',
            product_id: line.product_id,
            name: line.name,
            unit_price: line.price,
            quantity: line.quantity,
            currencies: vendorMap[code]?.currencies,
          });
      }
      return next;
    });
    setOpenOrderId(null);
    goTab('cart');
  };

  // ── Checkout ──
  const placeOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cart.length || submitting) return;
    setSubmitting(true);
    setCheckoutError(null);
    try {
      const combinedNote =
        [
          anyDelivery && dropoffTime ? `Drop-off: ${dropoffTime}` : null,
          anyDelivery && riderInstruction ? `Rider: ${riderInstruction}` : null,
          note.trim() || null,
        ]
          .filter(Boolean)
          .join(' · ') || undefined;
      const res = await marketFetch<{ orders: MarketPlacedOrder[]; telegram_verified?: boolean }>('checkout', {
        method: 'POST',
        body: JSON.stringify({
          lines: cartLines(),
          fulfilment: 'Pickup',
          fulfilment_by_shop: fulfilmentPayload,
          address_obj: anyDelivery
            ? {
                label: 'Home',
                recipient: customerName.trim() || undefined,
                phone: customerPhone.trim() || undefined,
                line1: addrLine1.trim(),
                landmark: addrLandmark.trim() || undefined,
                lat: addrCoords?.lat,
                lng: addrCoords?.lng,
              }
            : undefined,
          note: combinedNote,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim() || undefined,
          customer_email: customerEmail.trim() || undefined,
          init_data: getInitData() || undefined,
        }),
      });
      const placed = res.orders || [];
      for (const o of placed) if (o.session_token) rememberShopToken(o.vendor_code, o.session_token);
      setKnownShops(
        rememberKnownShops(
          placed.map((o) => ({ code: o.vendor_code, name: o.vendor_name, currency: o.currency, logo_url: vendorMap[o.vendor_code]?.logo_url })),
        ),
      );
      setTokenVersion((v) => v + 1);
      setCart([]);
      setNote('');
      setCartStep('cart');
      setConfirmed({ orders: placed, telegramVerified: Boolean(res.telegram_verified) });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
      hapticNotify('success');
    } catch (err) {
      setCheckoutError(plainError(err, t('order_failed')));
      hapticNotify('error');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Navigation ──
  const goTab = useCallback((next: MarketTab) => {
    setConfirmed(null);
    setOpenOrderId(null);
    if (next === 'cart') setCartStep('cart');
    setTab(next);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
  }, []);

  const pickShop = (code: string) => {
    setVendorCode(code);
    setCategory('');
    goTab('home');
  };

  const filtered = Boolean(query.trim() || category || vendorCode);
  useTelegramBackButton(
    Boolean(selected) || sortOpen || Boolean(openOrderId) || Boolean(confirmed) || tab !== 'home' || filtered,
    () => {
      if (selected) setSelected(null);
      else if (sortOpen) setSortOpen(false);
      else if (openOrderId) setOpenOrderId(null);
      else if (confirmed) goTab('home');
      else if (tab === 'cart' && cartStep === 'checkout') setCartStep('cart');
      else if (tab !== 'home') goTab('home');
      else if (query) setQuery('');
      else if (category) setCategory('');
      else setVendorCode('');
    },
  );

  const browsing = tab === 'home' || tab === 'shops';
  const cartLabel = cartTotalsLabel(cart);
  useTelegramMainButton({
    visible: browsing && !confirmed && cartCount > 0 && !selected,
    text: `${t('view_cart', { count: cartCount })} · ${cartLabel}`,
    onClick: () => goTab('cart'),
  });

  // ── Render ──
  if (redirecting) {
    return (
      <AicserUi>
        <main className="flex min-h-dvh items-center justify-center bg-background text-muted-foreground" role="status" aria-label={t('loading')}>
          <Loader2 className="size-6 animate-spin" />
        </main>
      </AicserUi>
    );
  }

  const selectedVendor = selected ? vendorMap[selected.vendor_code] : undefined;
  const activeVendor = vendorCode ? vendorMap[vendorCode] : undefined;
  const sortLabel = t(MARKET_SORTS.find(([id]) => id === sort)?.[1] ?? 'sort_relevance');
  const inCheckout = tab === 'cart' && cartStep === 'checkout' && cart.length > 0;
  const showNav = !confirmed && !inCheckout;
  const showWebCartBar = browsing && !confirmed && cartCount > 0 && !selected && !isInsideTelegramWebApp();
  const showActionBar = !confirmed && tab === 'cart' && cart.length > 0;

  const navItems: NavItem<MarketTab>[] = [
    { id: 'home', label: t('nav_home'), icon: <Home className="size-[22px]" /> },
    { id: 'shops', label: t('nav_shops'), icon: <Store className="size-[22px]" /> },
    { id: 'cart', label: t('nav_cart'), icon: <ShoppingCart className="size-[22px]" />, badge: cartCount },
    { id: 'orders', label: t('nav_orders'), icon: <Package className="size-[22px]" /> },
  ];

  const sellCard = (
    <a href="/shop" className={cn(CARD, 'flex items-center gap-3 p-4 text-left transition-colors hover:bg-muted')}>
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', TINT, ACCENT_TEXT)}>
        <Store className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-5">{t('sell_on_market_title')}</span>
        <span className="block text-[13px] leading-[18px] text-muted-foreground">{t('sell_on_market_body')}</span>
      </span>
      <span className={cn('shrink-0 text-[13px] font-semibold', ACCENT_TEXT)}>{t('sell_on_market')}</span>
    </a>
  );

  const deliveryWords = (v: MarketVendor) =>
    !v.delivers
      ? t('pickup_only')
      : (v.delivery_fee_status === 'charged' || (v.delivery_fee_status == null && v.delivery_fee > 0))
        ? t('delivery_fee_value', { fee: formatMoney(v.delivery_fee, v.currency) })
        : t('delivery_fee_confirmed_by_shop');

  const shopsRow =
    vendors.length > 0 ? (
      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" role="group" aria-label={t('nav_shops')}>
        <button
          type="button"
          aria-pressed={vendorCode === ''}
          onClick={() => setVendorCode('')}
          className={cn(CARD, 'flex w-36 shrink-0 flex-col items-start gap-2 p-3 text-left', vendorCode === '' && 'ring-2 ring-primary')}
        >
          <ShopAvatar name={t('all_vendors')} icon={<Store className="size-5" />} className="size-10" />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold leading-[18px]">{t('all_vendors')}</span>
            <span className="block truncate text-[11px] leading-4 text-muted-foreground">{t('market_verified_shops', { count: vendors.length })}</span>
          </span>
        </button>
        {vendors.map((v) => (
          <button
            key={v.code}
            type="button"
            aria-pressed={vendorCode === v.code}
            onClick={() => setVendorCode(vendorCode === v.code ? '' : v.code)}
            className={cn(CARD, 'flex w-44 shrink-0 flex-col items-start gap-2 p-3 text-left', vendorCode === v.code && 'ring-2 ring-primary')}
          >
            <ShopAvatar name={v.name} logoUrl={v.logo_url} className="size-10 text-[13px]" />
            <span className="w-full min-w-0">
              <span className="flex items-center gap-1 text-[13px] font-semibold leading-[18px]">
                <span className="truncate">{v.name}</span>
                <BadgeCheck className={cn('size-3.5 shrink-0', ACCENT_TEXT)} aria-label={t('verified_merchant')} />
              </span>
              <span className="block truncate text-[11px] leading-4 text-muted-foreground">
                {[v.products != null ? t('products_count', { count: v.products }) : null, v.delivers ? t('delivers_label') : t('pickup_only')]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
          </button>
        ))}
      </div>
    ) : loading ? (
      <div className="-mx-4 flex gap-3 overflow-hidden px-4 pb-1" aria-hidden>
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className={cn(CARD, 'h-[104px] w-44 shrink-0 animate-pulse bg-foreground/[0.04]')} />
        ))}
      </div>
    ) : null;

  const productGrid = loading && items.length === 0 ? (
    <div aria-busy="true">
      <ProductGridSkeleton count={8} />
    </div>
  ) : loadError ? (
    <EmptyState
      icon={<AlertTriangle className="size-7" />}
      text={t('market_load_failed')}
      action={
        <button type="button" onClick={() => void load(0)} className={SECONDARY_BTN}>
          <RefreshCw className="size-4" />
          {t('try_again')}
        </button>
      }
    />
  ) : items.length === 0 ? (
    <EmptyState
      icon={<ShoppingBag className="size-7" />}
      text={reason === 'no_listings' ? t('market_no_listings') : reason === 'no_match' ? t('market_no_match', { query: query.trim() }) : t('no_products')}
      action={
        filtered ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory('');
              setVendorCode('');
            }}
            className={SECONDARY_BTN}
          >
            {t('clear_filters')}
          </button>
        ) : null
      }
    />
  ) : (
    <>
      <div className={GRID}>
        {items.map((p) => {
          const base = marketCartKey(p.vendor_code, p.id);
          return (
            <ProductCard
              key={base}
              product={toProduct(p)}
              money={currencyMoney(p.currency)}
              inCartQty={qtyByKey.get(base) ?? 0}
              meta={<VendorLine item={p} />}
              onOpen={() => setSelected(p)}
              onAdd={() => addToCart(p)}
              onIncrease={() => updateQty(base, 1)}
              onDecrease={() => updateQty(base, -1)}
            />
          );
        })}
      </div>
      {items.length < total ? (
        <button type="button" disabled={loadingMore} onClick={() => void load(items.length)} className={cn(SECONDARY_BTN, 'w-full disabled:opacity-60')}>
          {loadingMore ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('load_more')}
        </button>
      ) : null}
    </>
  );

  const homeScreen = (
    <>
      <header className="sticky top-0 z-20 flex flex-col gap-3 bg-background/95 px-4 pb-3 pt-3 backdrop-blur">
        <StoreHeader
          avatar={<ShopAvatar name={t('marketplace_title')} icon={<ShoppingBag className="size-5" />} />}
          title={t('marketplace_title')}
          subtitle={
            vendors.length > 0 ? (
              <span className="inline-flex items-center gap-1">
                <BadgeCheck className={cn('size-3.5 shrink-0', ACCENT_TEXT)} />
                {t('market_verified_shops', { count: vendors.length })}
              </span>
            ) : null
          }
        />
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t('search_placeholder')}
          trailing={
            <button
              type="button"
              onClick={() => setSortOpen(true)}
              aria-label={`${t('sort_label')}: ${sortLabel}`}
              aria-pressed={sort !== 'relevance'}
              className={cn(
                'relative flex size-12 shrink-0 items-center justify-center rounded-full shadow-sm',
                sort !== 'relevance' ? 'bg-primary text-primary-foreground' : 'bg-card ring-1 ring-border/50',
              )}
            >
              <ArrowUpDown className="size-5" />
            </button>
          }
        />
      </header>

      <main className="flex flex-1 flex-col gap-6 px-4 pt-1">
        {shopsRow}

        {categories.length > 0 ? (
          <CategoryRail
            categories={categories}
            value={category}
            onChange={setCategory}
            allLabel={t('all_categories')}
            label={t('nav_categories')}
            images={categoryImages}
          />
        ) : null}

        <section className="flex flex-col gap-3">
          <SectionTitle
            title={query.trim() ? t('results_for', { query: query.trim() }) : category || activeVendor?.name || t('all_products')}
            action={
              <button type="button" onClick={() => setSortOpen(true)} className="inline-flex min-h-9 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">
                {!loading ? <span className="tabular-nums">{t('products_count', { count: total })}</span> : null}
                {sort !== 'relevance' ? <span className={cn('font-semibold', ACCENT_TEXT)}>· {sortLabel}</span> : null}
              </button>
            }
          />
          {activeVendor ? (
            <div className={cn(CARD, 'flex items-center gap-3 p-3')}>
              <ShopAvatar name={activeVendor.name} logoUrl={activeVendor.logo_url} className="size-10 text-[13px]" />
              <div className="min-w-0 flex-1">
                <p className="m-0 flex items-center gap-1 text-[15px] font-semibold leading-5">
                  <span className="truncate">{activeVendor.name}</span>
                  <BadgeCheck className={cn('size-4 shrink-0', ACCENT_TEXT)} aria-label={t('verified_merchant')} />
                </p>
                <p className="m-0 truncate text-[13px] text-muted-foreground">
                  {[deliveryWords(activeVendor), activeVendor.delivery_eta].filter(Boolean).join(' · ')}
                </p>
              </div>
              <a
                href={activeVendor.store_path || `/tg/s/${encodeURIComponent(activeVendor.code)}`}
                className={cn('inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full pl-3 pr-2 text-[13px] font-semibold', TINT, ACCENT_TEXT)}
              >
                {t('visit_shop')}
                <ChevronRight className="size-4" />
              </a>
            </div>
          ) : null}
          {productGrid}
        </section>

        {!loading && !loadError ? sellCard : null}
      </main>
    </>
  );

  const shopsScreen = (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-3">
      <ScreenHeader title={t('shops_title')} onBack={() => goTab('home')} />
      {vendors.length === 0 && loading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 min-[900px]:grid-cols-3" aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className={cn(CARD, 'h-40 animate-pulse bg-foreground/[0.04]')} />
          ))}
        </div>
      ) : vendors.length === 0 ? (
        <EmptyState icon={<Store className="size-7" />} text={loadError ? t('market_load_failed') : t('market_no_listings')} />
      ) : (
        <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 min-[900px]:grid-cols-3">
          {vendors.map((v) => (
            <li key={v.code} className={cn(CARD, 'flex flex-col gap-3 p-4')}>
              <div className="flex items-center gap-3">
                <ShopAvatar name={v.name} logoUrl={v.logo_url} />
                <div className="min-w-0 flex-1">
                  <p className="m-0 flex items-center gap-1 text-[15px] font-bold leading-5">
                    <span className="truncate">{v.name}</span>
                    <BadgeCheck className={cn('size-4 shrink-0', ACCENT_TEXT)} aria-label={t('verified_merchant')} />
                  </p>
                  <p className="m-0 truncate text-[13px] text-muted-foreground">
                    {v.products != null ? t('products_count', { count: v.products }) : null}
                    {v.address ? ` · ${v.address}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className={cn('inline-flex h-7 items-center gap-1 rounded-full px-3 text-[11px] font-semibold', TINT, ACCENT_TEXT)}>
                  {v.delivers ? <Truck className="size-3.5" /> : <Store className="size-3.5" />}
                  {deliveryWords(v)}
                </span>
                {v.delivery_eta ? <span className="inline-flex h-7 items-center rounded-full bg-muted px-3 text-[11px] font-medium">{v.delivery_eta}</span> : null}
              </div>
              <div className="mt-auto grid grid-cols-2 gap-2">
                <button type="button" onClick={() => pickShop(v.code)} className={cn(PRIMARY_BTN, 'min-h-10 px-3 text-[13px]')}>
                  {t('see_products')}
                </button>
                <a href={v.store_path || `/tg/s/${encodeURIComponent(v.code)}`} className={cn(SECONDARY_BTN, 'min-h-10 px-3 text-[13px]')}>
                  {t('visit_shop')}
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
      {sellCard}
    </main>
  );

  // Cart: one card per shop.
  const feeText = (status: DeliveryFeeStatus, amount: number, ccy: string) =>
    status === 'charged' ? formatMoney(amount, ccy) : status === 'free' ? t('free_label') : status === 'none' ? t('pickup') : t('delivery_fee_tbc');

  const shopGroups = groups.map((g) => {
    const v = vendorMap[g.code];
    const qshop = quote?.shops.find((s) => s.vendor_code === g.code);
    const ful = fulfilmentFor(g.code);
    const status = shopFeeStatus(ful, v, qshop);
    const choices = g.items[0]?.currencies || v?.currencies || [g.currency];
    const paying = payIn[g.code] || qshop?.pay_currency || g.currency;
    return { g, v, qshop, ful, status, choices, paying };
  });
  const anyToConfirm = shopGroups.some((s) => s.ful === 'Delivery' && s.status === 'to_confirm');

  const cartScreen = (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-3">
      <ScreenHeader
        title={cart.length ? t('cart_title', { count: cartCount }) : t('your_cart')}
        onBack={() => goTab('home')}
        right={
          cart.length ? (
            <button
              type="button"
              onClick={() => {
                if (typeof window === 'undefined' || window.confirm(t('clear_cart_confirm'))) setCart([]);
              }}
              aria-label={t('clear_cart')}
              className={cn(ICON_BTN, 'text-destructive')}
            >
              <X className="size-4" />
            </button>
          ) : null
        }
      />
      {groups.length === 0 ? (
        <EmptyState
          icon={<ShoppingCart className="size-7" />}
          text={t('cart_empty')}
          action={
            <button type="button" onClick={() => goTab('home')} className={PRIMARY_BTN}>
              {t('browse_products')}
            </button>
          }
        />
      ) : (
        <>
          {groups.length > 1 ? <p className="m-0 text-[13px] text-muted-foreground">{t('each_shop_own_order', { count: groups.length })}</p> : null}
          {shopGroups.map(({ g, v, qshop, ful, status, choices, paying }) => (
            <section key={g.code} className={cn(CARD, 'flex flex-col overflow-hidden')} aria-label={g.name}>
              <div className="flex items-center gap-3 px-4 pb-2 pt-4">
                <ShopAvatar name={g.name} logoUrl={v?.logo_url} className="size-10 text-[13px]" />
                <div className="min-w-0 flex-1">
                  <p className="m-0 flex items-center gap-1 text-[15px] font-bold leading-5">
                    <span className="truncate">{g.name}</span>
                    <BadgeCheck className={cn('size-4 shrink-0', ACCENT_TEXT)} aria-label={t('verified_merchant')} />
                  </p>
                  <p className="m-0 text-[13px] text-muted-foreground">{t('items_count', { count: g.count })}</p>
                </div>
                <span className="shrink-0 text-[15px] font-bold tabular-nums">
                  {qshop ? formatMoney(qshop.subtotal_pay, qshop.pay_currency) : formatMoney(g.subtotal, g.currency)}
                </span>
              </div>

              <ul className="m-0 flex list-none flex-col gap-2 p-2">
                {g.items.map((item) => (
                  <li key={item.key} className="flex items-center gap-3 rounded-xl p-1">
                    <ProductImage src={item.photo_url} name={item.name} className="size-16 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <p className="m-0 line-clamp-2 text-[15px] font-semibold leading-5">{item.name}</p>
                      {item.variant ? <p className="m-0 text-[13px] text-muted-foreground">{item.variant}</p> : null}
                      <p className="m-0 text-[13px] font-bold tabular-nums">{formatMoney(item.unit_price, item.currency)}</p>
                    </div>
                    <QtyStepper value={item.quantity} onDecrease={() => updateQty(item.key, -1)} onIncrease={() => updateQty(item.key, 1)} />
                  </li>
                ))}
              </ul>

              <div className="flex flex-col gap-3 border-t px-4 py-3">
                {v?.delivers ? (
                  <div className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1" role="radiogroup" aria-label={`${t('fulfilment')} · ${g.name}`}>
                    {(['Delivery', 'Pickup'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        role="radio"
                        aria-checked={ful === f}
                        onClick={() => setFulfilmentBy((prev) => ({ ...prev, [g.code]: f }))}
                        className={cn(
                          'flex min-h-9 items-center justify-center gap-2 rounded-full px-3 text-[13px] font-semibold transition-colors',
                          ful === f ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground',
                        )}
                      >
                        {f === 'Delivery' ? <Truck className="size-4" /> : <Store className="size-4" />}
                        {f === 'Delivery' ? t('delivery') : t('pickup')}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground">
                    <Store className={cn('size-4 shrink-0', ACCENT_TEXT)} />
                    {t('shop_pickup_only')}
                  </p>
                )}
                {choices.length > 1 ? (
                  <div className="flex flex-wrap gap-2" role="group" aria-label={t('display_currency')}>
                    {choices.map((ccy) => (
                      <button
                        key={ccy}
                        type="button"
                        aria-pressed={paying === ccy}
                        className={chipClass(paying === ccy)}
                        onClick={() => setPayIn((prev) => ({ ...prev, [g.code]: ccy }))}
                      >
                        {t('pay_in', { currency: ccy })}
                      </button>
                    ))}
                  </div>
                ) : null}
                <dl className="m-0 flex flex-col gap-1 text-[13px]">
                  {ful === 'Delivery' ? (
                    <div className="flex justify-between gap-2 text-muted-foreground">
                      <dt>{t('delivery_fee_label')}</dt>
                      <dd className="m-0 text-right tabular-nums">{feeText(status, qshop?.shipping_pay ?? v?.delivery_fee ?? 0, qshop?.pay_currency || g.currency)}</dd>
                    </div>
                  ) : v?.pickup_address || v?.opening_hours ? (
                    <div className="flex justify-between gap-2 text-muted-foreground">
                      <dt>{t('pickup_from')}</dt>
                      <dd className="m-0 min-w-0 text-right">{[v.pickup_address, v.opening_hours].filter(Boolean).join(' · ')}</dd>
                    </div>
                  ) : null}
                  {ful === 'Delivery' && qshop && (qshop.amount_to_free ?? 0) > 0 ? (
                    <p className={cn('m-0 font-medium', ACCENT_TEXT)}>{t('add_for_free_delivery', { amount: formatMoney(qshop.amount_to_free ?? 0, qshop.book_currency) })}</p>
                  ) : null}
                  {qshop ? (
                    <div className="flex justify-between gap-2 font-semibold">
                      <dt>{t('total_label')}</dt>
                      <dd className="m-0 tabular-nums">{formatMoney(qshop.total_pay, qshop.pay_currency)}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            </section>
          ))}

          <Totals quote={quote} anyToConfirm={anyToConfirm} />
          {quote?.problems?.length ? (
            <p role="alert" className="m-0 rounded-2xl bg-amber-500/10 p-3 text-[13px] text-amber-900 dark:text-amber-200">
              {quote.problems[0]}
            </p>
          ) : null}

          <StickyBar aboveNav>
            <button
              type="button"
              disabled={Boolean(quote?.problems?.length)}
              onClick={() => {
                setCheckoutError(null);
                setCartStep('checkout');
                window.scrollTo({ top: 0 });
              }}
              className={cn(PRIMARY_BTN, 'w-full')}
            >
              <span className="truncate">{t('proceed_to_checkout')}</span>
              <ArrowRight className="size-5 shrink-0" />
            </button>
          </StickyBar>
        </>
      )}
    </main>
  );

  const checkoutScreen = (
    <form onSubmit={placeOrder} className="flex flex-1 flex-col gap-4 px-4 pt-3">
      <ScreenHeader title={t('checkout')} onBack={() => setCartStep('cart')} />

      <section className={cn(CARD, 'flex flex-col gap-3 p-4')}>
        <h3 className={cn(SECTION_LABEL, 'mb-1')}>{t('contact_details')}</h3>
        {signedInName ? <p className="m-0 text-[13px] text-muted-foreground">{t('signed_in_as', { name: signedInName })}</p> : null}
        <Input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={t('name_placeholder')} aria-label={t('name_placeholder')} autoComplete="name" className={FIELD} />
        <Input
          required={anyDelivery}
          type="tel"
          value={customerPhone}
          onChange={(e) => setCustomerPhone(e.target.value)}
          placeholder={anyDelivery ? t('rider_phone_placeholder') : t('phone_placeholder')}
          aria-label={anyDelivery ? t('rider_phone_placeholder') : t('phone_placeholder')}
          autoComplete="tel"
          className={FIELD}
        />
        <Input type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder={t('email_placeholder')} aria-label={t('email_placeholder')} autoComplete="email" className={FIELD} />
      </section>

      {anyDelivery ? (
        <section className={cn(CARD, 'p-4')} aria-labelledby="mk-address">
          <h3 id="mk-address" className={SECTION_LABEL}>
            <MapPin className={cn('size-4', ACCENT_TEXT)} />
            {t('delivery_address')}
          </h3>
          <div className="flex flex-col gap-3">
            <Input required value={addrLine1} onChange={(e) => setAddrLine1(e.target.value)} placeholder={t('delivery_address_placeholder')} aria-label={t('delivery_address_placeholder')} className={FIELD} />
            <Input value={addrLandmark} onChange={(e) => setAddrLandmark(e.target.value)} placeholder={t('landmark_placeholder')} aria-label={t('landmark_placeholder')} className={FIELD} />
            <button
              type="button"
              onClick={captureGpsPin}
              disabled={locating}
              className={cn('flex min-h-12 items-center justify-center gap-2 rounded-xl border border-dashed px-3 text-[15px] font-medium', addrCoords ? ACCENT_TEXT : 'text-foreground')}
            >
              {locating ? <Loader2 className="size-4 animate-spin" /> : <LocateFixed className="size-4" />}
              {addrCoords ? t('gps_pinned') : t('share_gps_pin')}
              {addrCoords ? (
                <span className="text-[11px] font-normal tabular-nums text-muted-foreground">
                  {addrCoords.lat.toFixed(4)}, {addrCoords.lng.toFixed(4)}
                </span>
              ) : null}
            </button>
            <p className="m-0 mt-1 text-[13px] font-semibold text-muted-foreground">{t('dropoff_time')}</p>
            <div className="flex flex-wrap gap-2">
              {DROPOFF_SLOTS.map(([value, key]) => (
                <button key={value} type="button" onClick={() => setDropoffTime(value)} className={chipClass(dropoffTime === value)} aria-pressed={dropoffTime === value}>
                  {t(key)}
                </button>
              ))}
            </div>
            <p className="m-0 mt-1 text-[13px] font-semibold text-muted-foreground">{t('rider_instruction')}</p>
            <div className="flex flex-wrap gap-2">
              {RIDER_INSTRUCTIONS.map(([value, key]) => (
                <button key={value} type="button" onClick={() => setRiderInstruction(value)} className={chipClass(riderInstruction === value)} aria-pressed={riderInstruction === value}>
                  {t(key)}
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section className={cn(CARD, 'p-4')}>
        <label htmlFor="market-order-note" className={SECTION_LABEL}>
          {t('order_note')}
        </label>
        <Input id="market-order-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('note_placeholder')} className={FIELD} />
      </section>

      <section className={cn(CARD, 'p-4')} aria-labelledby="mk-summary">
        <h3 id="mk-summary" className={SECTION_LABEL}>
          {t('order_summary')}
        </h3>
        <ul className="m-0 flex list-none flex-col divide-y p-0">
          {shopGroups.map(({ g, v, qshop, ful, status }) => (
            <li key={g.code} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex items-center gap-2">
                <ShopAvatar name={g.name} logoUrl={v?.logo_url} className="size-8 rounded-lg text-[11px]" />
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{g.name}</span>
                <span className="shrink-0 text-[13px] text-muted-foreground">{ful === 'Delivery' ? t('delivery') : t('pickup')}</span>
              </div>
              <p className="m-0 text-[13px] text-muted-foreground">
                {g.items.map((i) => `${i.quantity} × ${i.name}${i.variant ? ` (${i.variant})` : ''}`).join(', ')}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                {v?.online_payments ? (
                  <span className="inline-flex items-center gap-1">
                    <CreditCard className={cn('size-3.5', ACCENT_TEXT)} />
                    {t('pay_online')}
                  </span>
                ) : null}
                {v?.has_qr ? (
                  <span className="inline-flex items-center gap-1">
                    <QrCode className={cn('size-3.5', ACCENT_TEXT)} />
                    {t('pay_qr', { scheme: v.qr_scheme || 'QR' })}
                  </span>
                ) : null}
                {!v?.online_payments && !v?.has_qr ? <span>{t('pay_shop_contact', { name: g.name })}</span> : null}
              </div>
              <dl className="m-0 flex flex-col gap-1 text-[13px]">
                {ful === 'Delivery' ? (
                  <div className="flex justify-between gap-2 text-muted-foreground">
                    <dt>{t('delivery_fee_label')}</dt>
                    <dd className="m-0 tabular-nums">{feeText(status, qshop?.shipping_pay ?? v?.delivery_fee ?? 0, qshop?.pay_currency || g.currency)}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between gap-2 font-semibold">
                  <dt>{t('total_label')}</dt>
                  <dd className="m-0 tabular-nums">{qshop ? formatMoney(qshop.total_pay, qshop.pay_currency) : formatMoney(g.subtotal, g.currency)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </section>

      <Totals quote={quote} anyToConfirm={anyToConfirm} />

      {quote?.problems?.length ? (
        <p role="alert" className="m-0 rounded-2xl bg-amber-500/10 p-3 text-[13px] text-amber-900 dark:text-amber-200">
          {quote.problems[0]}
        </p>
      ) : null}
      {checkoutError ? (
        <p role="alert" className="m-0 rounded-2xl bg-destructive/10 p-3 text-[15px] text-destructive">
          {checkoutError}
        </p>
      ) : null}
      <p className="m-0 flex items-center justify-center gap-2 text-center text-[13px] text-muted-foreground">
        <ShieldCheck className={cn('size-3.5 shrink-0', ACCENT_TEXT)} />
        {t('each_shop_own_order', { count: groups.length })}
      </p>

      <StickyBar>
        <button type="submit" disabled={submitting || Boolean(quote?.problems?.length)} className={cn(PRIMARY_BTN, 'w-full')}>
          {submitting ? <Loader2 className="size-5 animate-spin" /> : null}
          <span className="truncate">{t('place_marketplace_order', { count: groups.length })}</span>
        </button>
      </StickyBar>
    </form>
  );

  const confirmationScreen = confirmed ? (
    <main className="flex flex-1 flex-col items-center gap-4 px-4 pt-6 text-center">
      <span className={cn('mt-6 flex size-24 items-center justify-center rounded-full', TINT)}>
        <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
          <Check className="size-9" strokeWidth={3} />
        </span>
      </span>
      <div>
        <h2 className="m-0 text-[22px] font-bold leading-7">{t('marketplace_orders_placed', { count: confirmed.orders.length })}</h2>
        <p className="m-0 mt-1 text-[15px] leading-5 text-muted-foreground">{t('market_orders_sub', { count: confirmed.orders.length })}</p>
      </div>
      {!confirmed.telegramVerified && isInsideTelegramWebApp() ? (
        <p role="status" className="m-0 w-full max-w-md rounded-2xl bg-muted p-3 text-left text-[13px]">
          {t('telegram_not_verified')}
        </p>
      ) : null}
      <ul className="m-0 flex w-full max-w-md list-none flex-col gap-3 p-0 text-left">
        {confirmed.orders.map((o) => (
          <ConfirmedShopOrder key={o.order_id} order={o} logoUrl={vendorMap[o.vendor_code]?.logo_url} />
        ))}
      </ul>
      <div className="flex w-full max-w-md flex-col gap-2">
        <button type="button" onClick={() => goTab('orders')} className={PRIMARY_BTN}>
          <Truck className="size-5" />
          {t('track_orders')}
        </button>
        <button type="button" onClick={() => goTab('home')} className={SECONDARY_BTN}>
          {t('continue_shopping')}
        </button>
      </div>
    </main>
  ) : null;

  const ordersScreen = (
    <StorefrontOrders
      code=""
      currency="USD"
      orders={orders}
      loading={ordersLoading}
      hasTokens={hasTokens}
      tokenForOrder={(id) => orderOwners[id]?.token ?? null}
      error={ordersError}
      updatedAt={ordersUpdatedAt}
      telegramSignIn={tgAuth === 'failed' || tgAuth === 'pending' || (tgAuth !== 'ok' && Boolean(ready && getInitData()))}
      signingIn={tgAuth === 'pending'}
      botUrl={marketBotUrl}
      onRetry={() => void retryOrders()}
      cancellingId={cancellingId}
      openOrderId={openOrderId}
      onOpenOrder={setOpenOrderId}
      onBack={() => goTab('home')}
      onRefresh={() => void loadOrders()}
      onCancel={(id) => void cancelOrder(id)}
      onReorder={reorder}
      onBrowse={() => goTab('home')}
    />
  );

  return (
    <AicserUi>
      <div className="min-h-dvh bg-background text-foreground">
        <div
          className={cn(SHELL, 'flex min-h-dvh flex-col overflow-x-hidden')}
          style={{ paddingBottom: contentBottomPadding({ nav: showNav, cartBar: showWebCartBar, actionBar: showActionBar }) }}
        >
          {confirmationScreen ??
            (tab === 'home'
              ? homeScreen
              : tab === 'shops'
                ? shopsScreen
                : tab === 'cart'
                  ? inCheckout
                    ? checkoutScreen
                    : cartScreen
                  : ordersScreen)}

          {!confirmed && tab === 'orders' && !hasTokens && !getInitData() && marketBotUrl && ready ? (
            <div className="px-4 pb-4">
              <a href={marketBotUrl} target="_blank" rel="noreferrer" className={cn(SECONDARY_BTN, 'w-full')}>
                <MessageCircle className="size-4" />
                {t('open_in_telegram')}
              </a>
            </div>
          ) : null}

          {showWebCartBar ? <CartBar label={t('view_cart', { count: cartCount })} total={cartLabel} onClick={() => goTab('cart')} aboveNav={showNav} /> : null}

          {showNav ? <BottomNav items={navItems} active={tab} onSelect={goTab} /> : null}

          <ProductDetailSheet
            product={selected ? toProduct(selected) : null}
            info={selected ? shopInfoFor(selected, selectedVendor) : EMPTY_INFO}
            money={currencyMoney(selected?.currency || 'USD')}
            related={
              selected
                ? items
                    .filter((p) => p.vendor_code === selected.vendor_code && p.id !== selected.id && selected.category && p.category === selected.category)
                    .slice(0, 10)
                    .map(toProduct)
                : []
            }
            onOpenProduct={(p) => {
              const hit = items.find((x) => x.vendor_code === selected?.vendor_code && x.id === p.id);
              if (hit) setSelected(hit);
            }}
            onAdd={(_p, variant, qty) => {
              if (selected) addToCart(selected, variant, qty);
              setSelected(null);
            }}
            onClose={() => setSelected(null)}
            shop={
              selected
                ? {
                    name: selected.vendor_name,
                    verified: selected.vendor_verified ?? true,
                    logoUrl: selectedVendor?.logo_url ?? selected.vendor_logo_url,
                    href: selected.store_path || `/tg/s/${encodeURIComponent(selected.vendor_code)}`,
                  }
                : undefined
            }
          />

          <Sheet open={sortOpen} onOpenChange={setSortOpen}>
            <SheetContent
              side="bottom"
              showCloseButton={false}
              aria-describedby={undefined}
              className="mx-auto flex max-h-[88dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-t-3xl border-0 bg-background p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="flex items-center justify-between gap-2">
                <SheetTitle className="m-0 text-lg font-bold leading-6">{t('sort_title')}</SheetTitle>
                <button type="button" onClick={() => setSortOpen(false)} aria-label={t('close')} className={ICON_BTN}>
                  <X className="size-5" />
                </button>
              </div>
              <div className={cn(CARD, 'flex flex-col divide-y')} role="radiogroup" aria-label={t('sort_title')}>
                {MARKET_SORTS.map(([id, key]) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={sort === id}
                      onClick={() => {
                        setSort(id);
                        setSortOpen(false);
                      }}
                      className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-[15px]"
                    >
                      <span className={sort === id ? 'font-semibold' : ''}>{t(key)}</span>
                      {sort === id ? <Check className={cn('size-5', ACCENT_TEXT)} /> : null}
                    </button>
                ))}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </AicserUi>
  );
}

const EMPTY_INFO: StorefrontInfo = {
  code: '',
  name: '',
  currency: 'USD',
  delivers: false,
  has_qr: false,
  online_payments: false,
  categories: [],
  total_products: 0,
};

/** The screen's main action, fixed at the bottom of the content column (above the tab bar on Cart). */
function StickyBar({ children, aboveNav }: { children: React.ReactNode; aboveNav?: boolean }) {
  return (
    <div
      className={cn(
        SHELL,
        'fixed inset-x-0 z-20 border-t bg-card/95 px-4 pt-3 backdrop-blur',
        aboveNav ? 'bottom-[calc(4rem+env(safe-area-inset-bottom))] pb-3' : 'bottom-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]',
      )}
    >
      <div className="mx-auto max-w-xl">{children}</div>
    </div>
  );
}

/** Grand total per currency (shops in different currencies are never added together). */
function Totals({ quote, anyToConfirm }: { quote: MarketQuote | null; anyToConfirm: boolean }) {
  const t = useTranslations('storefront');
  if (!quote?.by_currency.length) return null;
  return (
    <div className={cn(CARD, 'flex flex-col gap-2 p-4')}>
      {quote.by_currency.map((row) => (
        <div key={row.currency} className="flex items-baseline justify-between">
          <span className="text-[15px] font-bold">{t('total_label')}</span>
          <span className="text-[22px] font-bold leading-7 tabular-nums">{formatMoney(row.total, row.currency)}</span>
        </div>
      ))}
      {anyToConfirm ? <p className="m-0 text-right text-[11px] text-muted-foreground">{t('total_excludes_delivery')}</p> : null}
    </div>
  );
}

/** One shop's order on the confirmation screen: number, total, delivery line and how to pay that shop. */
function ConfirmedShopOrder({ order: o, logoUrl }: { order: MarketPlacedOrder; logoUrl?: string | null }) {
  const t = useTranslations('storefront');
  const payCcy = o.pay_currency || o.currency;
  const payTotal = o.pay_total ?? o.total;
  const status = o.shipping_fee_status ?? (o.fulfilment === 'Delivery' ? ((o.shipping_fee ?? 0) > 0 ? 'charged' : 'to_confirm') : 'none');
  return (
    <li className={cn(CARD, 'flex flex-col gap-3 p-4')}>
      <div className="flex items-center gap-3">
        <ShopAvatar name={o.vendor_name} logoUrl={logoUrl} className="size-10 text-[13px]" />
        <div className="min-w-0 flex-1">
          <p className="m-0 truncate text-[15px] font-semibold leading-5">{o.vendor_name}</p>
          <p className="m-0 text-[13px] text-muted-foreground">
            {t('order_number', { number: o.number })} · {o.fulfilment === 'Delivery' ? t('delivery') : t('pickup')}
          </p>
        </div>
        <span className="shrink-0 text-[15px] font-bold tabular-nums">{formatMoney(payTotal, payCcy)}</span>
      </div>
      {o.fulfilment === 'Delivery' ? (
        <p className="m-0 flex justify-between gap-2 text-[13px] text-muted-foreground">
          <span>{t('delivery_fee_label')}</span>
          <span className="tabular-nums">
            {status === 'charged' ? formatMoney(o.shipping_fee ?? 0, o.currency) : status === 'free' ? t('free_label') : t('delivery_fee_tbc')}
          </span>
        </p>
      ) : null}
      {o.payment_url ? (
        <a href={o.payment_url} target="_blank" rel="noreferrer" className={cn(PRIMARY_BTN, 'w-full')}>
          <CreditCard className="size-5" />
          {t('pay_now')}
        </a>
      ) : o.has_qr && o.qr_url ? (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-muted p-3 text-center">
          <p className="m-0 text-[15px] font-semibold">{t('scan_qr', { scheme: o.qr_scheme || 'QR' })}</p>
          <p className="m-0 text-[13px] text-muted-foreground">{t('pay_amount', { amount: formatMoney(payTotal, payCcy) })}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- merchant payment QR from the public storefront API */}
          <img src={o.qr_url} alt={t('payment_qr')} className="max-h-64 w-full rounded-xl bg-white object-contain p-2" />
          {o.bot_url ? (
            <>
              <p className="m-0 text-[13px] text-muted-foreground">{t('send_slip_hint')}</p>
              <a
                href={o.bot_url}
                target="_blank"
                rel="noreferrer"
                className={cn('inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-[13px] font-semibold', TINT, ACCENT_TEXT)}
              >
                <MessageCircle className="size-4" />
                {t('send_slip')}
              </a>
            </>
          ) : null}
        </div>
      ) : (
        <p className="m-0 text-[13px] text-muted-foreground">{t('pay_shop_contact', { name: o.vendor_name })}</p>
      )}
    </li>
  );
}

/** Vendor line on a marketplace card: links to the shop's own storefront. */
function VendorLine({ item }: { item: MarketItem }) {
  const cls = 'inline-flex max-w-full items-center gap-1 text-[11px] font-medium leading-4 text-muted-foreground';
  const inner = (
    <>
      <BadgeCheck className={cn('size-3 shrink-0', ACCENT_TEXT)} />
      <span className="truncate">{item.vendor_name}</span>
    </>
  );
  return item.store_path ? (
    <a href={item.store_path} className={cn(cls, 'hover:text-foreground')}>
      {inner}
    </a>
  ) : (
    <span className={cls}>{inner}</span>
  );
}
