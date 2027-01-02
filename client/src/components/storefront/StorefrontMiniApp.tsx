'use client';

/**
 * Customer-facing Telegram Mini App & web storefront (/tg/s/[code] and /store/[code]).
 * - Home (shop header, search with recent searches + filters, delivery banner, category chips, product grid),
 *   Categories, Saved (favourites on this device), Cart → Checkout, My orders with tracking — bottom tab bar.
 * - Automatic Telegram WebApp initData sign-in + guest web checkout fallback; follows Telegram's light/dark theme.
 * - Structured saved addresses with optional 1-tap GPS pin; live server-side quote, free-delivery progress, promo codes.
 * - Debounced cart sync for abandoned-cart recovery; payment link or shop QR after ordering; receipts; cancel/refund;
 *   1-tap reorder. White-label: the shop's own name, logo and brand colour (Aicser accent when none is set).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Check,
  Clock,
  CreditCard,
  Heart,
  Home,
  Info,
  LayoutGrid,
  Loader2,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Search,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Input } from '@/components/aicser-ui/input';
import { Sheet, SheetContent, SheetTitle } from '@/components/aicser-ui/sheet';
import { Switch } from '@/components/aicser-ui/switch';
import {
  hapticImpact,
  hapticNotify,
  isInsideTelegramWebApp,
  useTelegramBackButton,
  useTelegramMainButton,
} from '@/hooks/useTelegramWebApp';
import { applyStorefrontBrandColor } from '@/lib/storefrontBrand';
import { cn } from '@/lib/ui/utils';
import { ProductDetailSheet } from './ProductDetailSheet';
import { CartStep, CheckoutStep, type CheckoutState } from './StorefrontCheckout';
import { StorefrontOrders } from './StorefrontOrders';
import {
  ACCENT_TEXT,
  BottomNav,
  CARD,
  CartBar,
  CategoryCard,
  CategoryRail,
  chipClass,
  EmptyState,
  GRID,
  ICON_BTN,
  PRIMARY_BTN,
  ProductCard,
  ProductGridSkeleton,
  ProductImage,
  ScreenHeader,
  SearchField,
  SECONDARY_BTN,
  SectionTitle,
  SHELL,
  ShopAvatar,
  StoreHeader,
  StorefrontSkeleton,
  TINT,
  TopNav,
  type MoneyFormatter,
  type NavItem,
  type StoreTab,
} from './StorefrontParts';
import {
  cartKey,
  contentBottomPadding,
  deliveryFeeKind,
  forgetShopTokens,
  formatMoney,
  getInitData,
  isAuthError,
  mergeFavorites,
  mergeOrders,
  orderFeeStatus,
  pushRecentSearch,
  readFavorites,
  readRecentSearches,
  readShopTokens,
  rememberShopToken,
  secondaryAmount,
  shopFetch,
  toggleFavorite,
  unitPrice,
  waitForTelegramSdk,
  writeFavorites,
  writeRecentSearches,
  type CartItem,
  type CheckoutQuote,
  type CustomerProfile,
  type FavoriteProduct,
  type PlacedOrder,
  type SavedAddress,
  type StorefrontInfo,
  type StorefrontProduct,
  type VariantOption,
} from './storefrontLib';
import { useTelegramColorScheme } from './useTelegramColorScheme';
import { plainError } from '@/lib/ui/plainError';

// Public API of this module, kept for existing importers.
export { cartKey, formatMoney } from './storefrontLib';
export type { CartItem, SavedAddress, StorefrontBrand, StorefrontInfo, StorefrontProduct, VariantOption } from './storefrontLib';

export function StorefrontMiniApp({ code }: { code: string }) {
  const t = useTranslations('storefront');
  useTelegramColorScheme();
  const [info, setInfo] = useState<StorefrontInfo | null>(null);
  const [products, setProducts] = useState<StorefrontProduct[]>([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [loading, setLoading] = useState(true);
  const [productsLoading, setProductsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<StoreTab>('home');
  const [cartStep, setCartStep] = useState<'cart' | 'checkout'>('cart');
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [category, setCategory] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [shopInfoOpen, setShopInfoOpen] = useState(false);

  const [favorites, setFavorites] = useState<FavoriteProduct[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  // Every buyer token this device holds for the shop, newest first: tokens[0] is the one checkout uses (the Telegram
  // session once signed in); My orders asks with each, so guest orders from before signing in still show.
  const [tokens, setTokens] = useState<string[]>([]);
  const sessionToken = tokens[0] ?? null;
  const [tgAuth, setTgAuth] = useState<'idle' | 'pending' | 'ok' | 'failed' | 'none'>('idle');
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [orders, setOrders] = useState<PlacedOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  // 'auth': the server refused every token (expired or not this shop's), 'network': couldn't reach it, 'partial':
  // some orders shown, others couldn't be loaded. Never shown as "No orders yet".
  const [ordersError, setOrdersError] = useState<'auth' | 'network' | 'partial' | null>(null);
  const [ordersUpdatedAt, setOrdersUpdatedAt] = useState<number | null>(null);
  // Which token each order was listed with: cancel and receipt must use the customer that placed it.
  const [orderTokens, setOrderTokens] = useState<Record<string, string>>({});
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);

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
  // The photo in the hero: the first product with one when the store opened (it stays while the buyer browses).
  const [featured, setFeatured] = useState<StorefrontProduct | null>(null);
  const productsRef = useRef<HTMLElement | null>(null);
  const [detailProduct, setDetailProduct] = useState<StorefrontProduct | null>(null);
  const [displayCurrency, setDisplayCurrency] = useState<string>('');
  const searchTimer = useRef<number | null>(null);
  const cartSyncTimer = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const activeCurrency = displayCurrency || info?.currency || 'USD';
  const showMoney = useCallback(
    (bookAmount: number, explicitAlt?: number | null, explicitAltCcy?: string | null) => {
      const bookCcy = info?.currency || 'USD';
      if (!activeCurrency || activeCurrency === bookCcy) return formatMoney(bookAmount, bookCcy);
      const alt = secondaryAmount(bookAmount, info, explicitAlt, explicitAltCcy);
      return alt && alt.currency === activeCurrency ? formatMoney(alt.amount, alt.currency) : formatMoney(bookAmount, bookCcy);
    },
    [activeCurrency, info],
  );
  const money: MoneyFormatter = useMemo(
    () => ({
      show: showMoney,
      approx: (amount, explicitAlt, explicitAltCcy) => {
        if (activeCurrency !== (info?.currency || 'USD')) return null;
        const alt = secondaryAmount(amount, info, explicitAlt, explicitAltCcy);
        return alt ? `≈ ${formatMoney(alt.amount, alt.currency)}` : null;
      },
    }),
    [showMoney, activeCurrency, info],
  );

  useEffect(() => {
    setTokens(readShopTokens(code));
    try {
      const savedCart = localStorage.getItem(storageKey);
      if (savedCart) setCart(JSON.parse(savedCart));
      const sp = new URLSearchParams(window.location.search);
      // The Market bot's order-status messages open /tg/s/<code>?tab=orders.
      if (sp.get('tab') === 'orders') setTab('orders');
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
    setFavorites(readFavorites(code));
    setRecentSearches(readRecentSearches(code));
  }, [code, storageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart, storageKey]);

  // Layer 2 white-label: merchant colour on the page (no Aicser chrome). A layout effect, so the first frame that shows
  // the shop (the skeleton before it has no colour at all) already has the brand colour: no teal flash.
  useLayoutEffect(() => (info ? applyStorefrontBrandColor(info.brand?.color) : undefined), [info]);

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
        setError(plainError(e, t('not_found')));
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [code, t]);

  // Telegram sign-in: initData from the launch URL, the SDK (app/tg/layout.tsx) or this visit's sessionStorage — a
  // store opened from the marketplace is a new page without #tgWebAppData. Then /session, whose token becomes the
  // one checkout and My orders use.
  const signInWithTelegram = useCallback(async (): Promise<boolean> => {
    let initData = getInitData();
    const tg = await waitForTelegramSdk(initData ? 300 : 1500);
    tg?.ready?.();
    tg?.expand?.();
    initData = initData || getInitData();
    if (!initData) {
      setTgAuth('none');
      return false;
    }
    setTgAuth('pending');
    try {
      const res = await shopFetch<{ session_token: string; customer: CustomerProfile }>(
        `${encodeURIComponent(code)}/session`,
        { method: 'POST', body: JSON.stringify({ init_data: initData }) },
      );
      setTokens(rememberShopToken(code, res.session_token));
      setCustomer(res.customer);
      if (res.customer.address) setAddrLine1((prev) => prev || res.customer.address || '');
      if (res.customer.phone) setAddrPhone((prev) => prev || res.customer.phone || '');
      setTgAuth('ok');
      return true;
    } catch {
      // Guest checkout still works; My orders offers to try again.
      setTgAuth('failed');
      return false;
    }
  }, [code]);

  useEffect(() => {
    void signInWithTelegram();
  }, [signInWithTelegram]);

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

  // Load products whenever the search, category or filters change
  const maxPriceNum = maxPrice.trim() && Number(maxPrice) > 0 ? Number(maxPrice) : null;
  const loadProducts = useCallback(
    async (q: string, cat: string, offset = 0, append = false) => {
      if (append) setLoadingMore(true);
      else setProductsLoading(true);
      try {
        const params = new URLSearchParams({ limit: '24', offset: String(offset) });
        if (q.trim()) params.set('q', q.trim());
        if (cat) params.set('category', cat);
        if (inStockOnly) params.set('in_stock', 'true');
        if (maxPriceNum != null) params.set('max_price', String(maxPriceNum));
        const res = await shopFetch<{ items: StorefrontProduct[]; total: number }>(
          `${encodeURIComponent(code)}/products?${params.toString()}`,
        );
        setProducts((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotalProducts(res.total);
        setFeatured((prev) => prev ?? res.items.find((p) => p.photo_url) ?? null);
      } catch {
        // handled silently
      } finally {
        setLoadingMore(false);
        setProductsLoading(false);
      }
    },
    [code, inStockOnly, maxPriceNum],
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
  const qtyByProduct = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of cart) m.set(i.product_id, (m.get(i.product_id) ?? 0) + i.quantity);
    return m;
  }, [cart]);
  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const savedProducts = useMemo(() => mergeFavorites(favorites, products), [favorites, products]);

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
    if (tokens.length === 0) {
      // Nothing to ask with: an earlier refusal stays on screen rather than turning into "No orders yet".
      setOrdersError((prev) => (prev === 'auth' ? 'auth' : null));
      return;
    }
    setOrdersLoading(true);
    const results = await Promise.allSettled(
      tokens.map((tok) => shopFetch<{ orders: PlacedOrder[] }>(`${encodeURIComponent(code)}/orders`, undefined, tok)),
    );
    const lists: PlacedOrder[][] = [];
    const refused: string[] = [];
    const owners: Record<string, string> = {};
    let unreachable = false;
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        const list = r.value.orders || [];
        lists.push(list);
        for (const o of list) if (!(o.id in owners)) owners[o.id] = tokens[i];
      }
      else if (isAuthError(r.reason)) refused.push(tokens[i]);
      else unreachable = true;
    });
    if (lists.length > 0) {
      const merged = mergeOrders(lists);
      setOrders(merged);
      setOrderTokens(owners);
      setOrdersUpdatedAt(Date.now());
      setOrdersError(refused.length > 0 || unreachable ? 'partial' : null);
    } else {
      setOrdersError(unreachable ? 'network' : 'auth');
    }
    // A refused token never works again (expired, or signed with another key): stop sending it.
    if (refused.length > 0) setTokens(forgetShopTokens(code, refused));
    setOrdersLoading(false);
  }, [code, tokens]);

  // My orders shows live status: load when the screen opens, when the app comes back to the front, and every 30 s.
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

  const retryOrders = useCallback(async () => {
    setOrdersError(null);
    if (tgAuth !== 'ok' && getInitData()) await signInWithTelegram();
    else void loadOrders();
  }, [loadOrders, signInWithTelegram, tgAuth]);

  const addToCart = useCallback((product: StorefrontProduct, variant?: VariantOption, quantity = 1) => {
    const price = unitPrice(product, variant);
    const key = cartKey(product.id, variant?.label);
    hapticImpact('light');
    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) return prev.map((i) => (i.key === key ? { ...i, quantity: i.quantity + quantity } : i));
      return [
        ...prev,
        { key, product_id: product.id, name: product.name, variant: variant?.label, unit_price: price, quantity, photo_url: product.photo_url },
      ];
    });
  }, []);

  const updateQty = useCallback((key: string, delta: number) => {
    hapticImpact('light');
    setCart((prev) => prev.map((i) => (i.key === key ? { ...i, quantity: i.quantity + delta } : i)).filter((i) => i.quantity > 0));
  }, []);

  const removeItem = useCallback((key: string) => {
    hapticImpact('light');
    setCart((prev) => prev.filter((i) => i.key !== key));
  }, []);

  const onToggleFavorite = useCallback(
    (p: StorefrontProduct) => {
      hapticImpact('light');
      setFavorites((prev) => {
        const next = toggleFavorite(prev, p);
        writeFavorites(code, next);
        return next;
      });
    },
    [code],
  );

  const rememberSearch = useCallback(
    (q: string) => {
      setRecentSearches((prev) => {
        const next = pushRecentSearch(prev, q);
        if (next !== prev) writeRecentSearches(code, next);
        return next;
      });
    },
    [code],
  );

  const clearRecentSearches = () => {
    setRecentSearches([]);
    writeRecentSearches(code, []);
  };

  const openProduct = useCallback(
    (p: StorefrontProduct) => {
      if (query.trim()) rememberSearch(query);
      setDetailProduct(p);
    },
    [query, rememberSearch],
  );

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
  const filtersActive = inStockOnly || maxPriceNum != null;
  const searching = Boolean(query.trim()) || filtersActive;

  const goTab = useCallback((next: StoreTab) => {
    setConfirmed(null);
    setOpenOrderId(null);
    if (next === 'cart') setCartStep('cart');
    setTab(next);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
  }, []);

  const telegramBackVisible =
    Boolean(detailProduct) ||
    Boolean(confirmed) ||
    filterOpen ||
    shopInfoOpen ||
    Boolean(openOrderId) ||
    tab !== 'home' ||
    Boolean(query) ||
    Boolean(category) ||
    searchFocused;
  useTelegramBackButton(telegramBackVisible, () => {
    if (detailProduct) setDetailProduct(null);
    else if (openOrderId) setOpenOrderId(null);
    else if (filterOpen) setFilterOpen(false);
    else if (shopInfoOpen) setShopInfoOpen(false);
    else if (confirmed) {
      setConfirmed(null);
      setTab('home');
    } else if (tab === 'cart' && cartStep === 'checkout') setCartStep('cart');
    else if (tab !== 'home') setTab('home');
    else if (query || searchFocused) {
      setQuery('');
      setSearchFocused(false);
      searchInputRef.current?.blur();
    } else setCategory('');
  });

  const browsing = tab === 'home' || tab === 'categories' || tab === 'saved';
  useTelegramMainButton({
    visible: browsing && !confirmed && cartCount > 0 && !detailProduct,
    text: `${t('view_cart', { count: cartCount })} · ${showMoney(grandTotal)}`,
    onClick: () => goTab('cart'),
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
      const guestFields = () => {
        payload.customer_name = guestName.trim() || customer?.name || undefined;
        payload.customer_phone = addrPhone.trim() || undefined;
        payload.customer_email = guestEmail.trim() || undefined;
      };
      if (!sessionToken) guestFields();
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
      type PlaceResult = { order: PlacedOrder; payment_url?: string | null; session_token?: string };
      const place = (tok: string | null) =>
        shopFetch<PlaceResult>(`${encodeURIComponent(code)}/orders`, { method: 'POST', body: JSON.stringify(payload) }, tok);
      let res: PlaceResult;
      try {
        res = await place(sessionToken);
      } catch (err) {
        if (!sessionToken || !isAuthError(err)) throw err;
        // The held session was refused (expired): forget it and place the order as a guest instead.
        setTokens(forgetShopTokens(code, [sessionToken]));
        guestFields();
        if (!payload.customer_name) throw new Error(t('session_expired_enter_name'));
        res = await place(null);
      }
      if (res.session_token) setTokens(rememberShopToken(code, res.session_token));
      const placedWith = res.session_token || (payload.customer_name ? null : sessionToken);
      setOrders((prev) => mergeOrders([[res.order], prev]));
      if (placedWith) setOrderTokens((prev) => ({ ...prev, [res.order.id]: placedWith }));
      setCart([]);
      setAppliedPromo('');
      setPromoInput('');
      setCartStep('cart');
      setConfirmed({ order: res.order, paymentUrl: res.payment_url });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
      hapticNotify('success');
    } catch (err) {
      setCheckoutError(plainError(err, t('order_failed')));
      hapticNotify('error');
    } finally {
      setSubmitting(false);
    }
  };

  const tokenForOrder = useCallback((orderId: string) => orderTokens[orderId] ?? sessionToken, [orderTokens, sessionToken]);

  const handleCancelOrRefund = async (orderId: string) => {
    const tok = tokenForOrder(orderId);
    if (!tok || cancellingId) return;
    setCancellingId(orderId);
    try {
      await shopFetch(
        `${encodeURIComponent(code)}/orders/${encodeURIComponent(orderId)}/cancel`,
        { method: 'POST', body: JSON.stringify({ reason: 'Requested from storefront' }) },
        tok,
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
      key: cartKey(line.product_id, line.variant || undefined),
      product_id: line.product_id,
      // The order calls it "T-Shirt (M)"; the cart shows the size on its own line.
      name: line.variant ? line.name.replace(` (${line.variant})`, '') : line.name,
      variant: line.variant || undefined,
      unit_price: line.price,
      quantity: line.quantity,
    })));
    setConfirmed(null);
    setOpenOrderId(null);
    setCartStep('cart');
    setTab('cart');
  };

  if (loading) {
    return (
      <AicserUi>
        <div className="min-h-dvh bg-background text-foreground">
          <StorefrontSkeleton label={t('loading')} />
        </div>
      </AicserUi>
    );
  }

  if (error || !info) {
    return (
      <AicserUi>
        <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center text-foreground">
          <span className="flex size-16 items-center justify-center rounded-full bg-foreground/[0.06] text-muted-foreground">
            <Store className="size-7" />
          </span>
          <p className="m-0 max-w-sm text-[15px] leading-5 text-muted-foreground">{error || t('not_found')}</p>
        </main>
      </AicserUi>
    );
  }

  const checkoutState: CheckoutState = {
    fulfilment,
    setFulfilment,
    dropoffTime,
    setDropoffTime,
    riderInstruction,
    setRiderInstruction,
    addrLine1,
    setAddrLine1,
    addrLandmark,
    setAddrLandmark,
    addrPhone,
    setAddrPhone,
    addrCoords,
    locating,
    captureGpsPin,
    savedAddresses,
    applySavedAddress,
    promoInput,
    setPromoInput,
    appliedPromo,
    setAppliedPromo,
    note,
    setNote,
    guestName,
    setGuestName,
    guestEmail,
    setGuestEmail,
    quote,
    cartSubtotal,
    grandTotal,
    submitting,
    checkoutError,
  };

  const renderGrid = (list: StorefrontProduct[]) => (
    <div className={GRID}>
      {list.map((product) => {
        const qty = qtyByProduct.get(product.id) ?? 0;
        return (
          <ProductCard
            key={product.id}
            product={product}
            money={money}
            inCartQty={qty}
            favorite={favoriteIds.has(product.id)}
            onOpen={() => openProduct(product)}
            onAdd={() => addToCart(product)}
            onIncrease={() => updateQty(cartKey(product.id), 1)}
            onDecrease={() => updateQty(cartKey(product.id), -1)}
            onToggleFavorite={() => onToggleFavorite(product)}
          />
        );
      })}
    </div>
  );

  const productList = productsLoading && products.length === 0 ? (
    <div aria-busy="true">
      <ProductGridSkeleton count={4} />
    </div>
  ) : products.length === 0 ? (
    <EmptyState
      icon={<ShoppingBag className="size-7" />}
      text={searching ? t('no_results') : t('no_products')}
      action={
        searching ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setInStockOnly(false);
              setMaxPrice('');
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
      {renderGrid(products)}
      {products.length < totalProducts ? (
        <button
          type="button"
          disabled={loadingMore}
          onClick={() => void loadProducts(query, category, products.length, true)}
          className={cn(SECONDARY_BTN, 'w-full disabled:opacity-60')}
        >
          {loadingMore ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('load_more')}
        </button>
      ) : null}
    </>
  );

  const feeKind = deliveryFeeKind(info);
  const deliveryBits = [
    feeKind === 'fee'
      ? t('delivery_fee_value', { fee: showMoney(info.delivery_fee ?? 0) })
      : feeKind === 'to_confirm'
        ? t('delivery_fee_confirmed_by_shop')
        : t('pickup_only'),
    info.delivers && info.free_delivery_over ? t('free_over', { amount: showMoney(info.free_delivery_over) }) : null,
    info.delivery_eta,
  ].filter(Boolean) as string[];

  const currencyToggle =
    info.currencies && info.currencies.length > 1 ? (
      <div className="flex h-10 shrink-0 items-center rounded-full bg-card p-1 shadow-sm ring-1 ring-border/50" role="group" aria-label={t('display_currency')}>
        {info.currencies.map((ccy) => (
          <button
            key={ccy}
            type="button"
            onClick={() => setDisplayCurrency(ccy)}
            aria-pressed={activeCurrency === ccy}
            className={cn(
              'h-8 rounded-full px-3 text-[11px] font-semibold transition-colors',
              activeCurrency === ccy ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {ccy}
          </button>
        ))}
      </div>
    ) : null;

  const logo = <ShopAvatar name={info.name} logoUrl={info.brand?.logo_url} />;
  const verifiedMark = info.verified ? (
    <BadgeCheck className={cn('size-[18px] shrink-0', ACCENT_TEXT)} aria-label={t('verified_merchant')} />
  ) : null;
  const headerSubtitle = info.brand?.tagline || [info.opening_hours, info.address].filter(Boolean).join(' · ') || null;

  const homeScreen = (
    <>
      <header className="sticky top-0 z-20 flex flex-col gap-3 bg-background/95 px-4 pb-3 pt-3 backdrop-blur lg:static lg:pt-5">
        <div className="lg:hidden">
        <StoreHeader
          avatar={logo}
          title={info.name}
          badge={verifiedMark}
          subtitle={headerSubtitle}
          actions={
            <>
              {currencyToggle}
              <button type="button" onClick={() => setShopInfoOpen(true)} aria-label={t('shop_info')} className={ICON_BTN}>
                <Info className="size-5" />
              </button>
            </>
          }
        />
        </div>
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t('search_placeholder')}
          inputRef={searchInputRef}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => window.setTimeout(() => setSearchFocused(false), 150)}
          onSubmit={() => {
            rememberSearch(query);
            searchInputRef.current?.blur();
          }}
          trailing={
            <button
              type="button"
              onClick={() => setFilterOpen(true)}
              aria-label={t('filters')}
              aria-pressed={filtersActive}
              className={cn(
                'relative flex size-12 shrink-0 items-center justify-center rounded-full shadow-sm',
                filtersActive ? 'bg-primary text-primary-foreground' : 'bg-card ring-1 ring-border/50',
              )}
            >
              <SlidersHorizontal className="size-5" />
            </button>
          }
        />
      </header>

      <main className="flex flex-1 flex-col gap-6 px-4 pt-1 lg:gap-8">
        {searchFocused && !query.trim() ? (
          <>
            {recentSearches.length > 0 ? (
              <section className="flex flex-col gap-3">
                <SectionTitle
                  title={t('recent_searches')}
                  action={
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={clearRecentSearches}
                      className="min-h-9 px-2 text-[13px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      {t('clear_all')}
                    </button>
                  }
                />
                <div className="flex flex-wrap gap-2">
                  {recentSearches.map((s) => (
                    <button key={s} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setQuery(s)} className={chipClass(false)}>
                      <Clock className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{s}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
            {info.categories.length > 0 ? (
              <section className="flex flex-col gap-3">
                <SectionTitle title={t('browse_categories')} />
                <div className="flex flex-wrap gap-2">
                  {info.categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setCategory(cat);
                        searchInputRef.current?.blur();
                      }}
                      className={chipClass(false)}
                    >
                      <Search className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{cat}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : null}

        {info.categories.length > 0 ? (
          <CategoryRail
            categories={info.categories}
            value={category}
            onChange={setCategory}
            allLabel={t('all_categories')}
            label={t('nav_categories')}
            images={info.category_images}
          />
        ) : null}

        {!searching && !category ? (
          <section
            className={cn('relative grid min-h-48 overflow-hidden rounded-3xl lg:min-h-[340px]', TINT, featured ? 'grid-cols-[minmax(0,1fr)_42%] lg:grid-cols-2' : 'grid-cols-1')}
            aria-label={t('shop_highlights')}
          >
            <div className="flex flex-col items-start justify-center gap-3 p-5 lg:gap-5 lg:p-12">
              <p className="m-0 text-balance text-[22px] font-bold leading-7 tracking-tight text-foreground lg:text-[44px] lg:leading-[1.1]">
                {info.brand?.tagline || t('welcome_to', { name: info.name })}
              </p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {deliveryBits.map((b) => (
                  <li key={b} className="flex items-center gap-2 text-[13px] font-medium text-foreground/80 lg:text-[15px]">
                    {b === info.delivery_eta ? <Clock className="size-4 shrink-0" /> : <Truck className="size-4 shrink-0" />}
                    {b}
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => productsRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })} className={cn(PRIMARY_BTN, 'min-h-11 px-5')}>
                {t('shop_now')}
                <ArrowRight className="size-4" />
              </button>
            </div>
            {featured ? (
              <button type="button" onClick={() => openProduct(featured)} aria-label={featured.name} className="relative min-h-full">
                <ProductImage src={featured.photo_url} name={featured.name} eager className="absolute inset-0" />
              </button>
            ) : null}
          </section>
        ) : null}

        <section ref={productsRef} className="flex scroll-mt-40 flex-col gap-3 lg:gap-5">
          <SectionTitle
            title={query.trim() ? t('results_for', { query: query.trim() }) : category || t('all_products')}
            action={<span className="text-[13px] text-muted-foreground tabular-nums">{t('products_count', { count: totalProducts })}</span>}
          />
          {productList}
        </section>
      </main>
    </>
  );

  const categoriesScreen = (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-3">
      <ScreenHeader title={t('nav_categories')} onBack={() => goTab('home')} />
      {info.categories.length === 0 ? (
        <EmptyState icon={<LayoutGrid className="size-7" />} text={t('no_categories')} />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 min-[900px]:grid-cols-4">
          {['', ...info.categories].map((cat) => (
            <CategoryCard
              key={cat || '__all'}
              label={cat || t('all_products')}
              all={!cat}
              active={category === cat}
              image={info.category_images?.[cat]}
              onClick={() => {
                setCategory(cat);
                goTab('home');
              }}
            />
          ))}
        </div>
      )}
    </main>
  );

  const savedScreen = (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-3">
      <ScreenHeader title={t('saved_title')} onBack={() => goTab('home')} />
      {savedProducts.length === 0 ? (
        <EmptyState
          icon={<Heart className="size-7" />}
          text={t('saved_empty')}
          action={
            <button type="button" onClick={() => goTab('home')} className={PRIMARY_BTN}>
              {t('browse_products')}
            </button>
          }
        />
      ) : (
        <>
          <p className="m-0 text-[13px] text-muted-foreground">{t('saved_on_device')}</p>
          {renderGrid(savedProducts)}
        </>
      )}
    </main>
  );

  const confirmationScreen = confirmed ? (
    <main className="flex flex-1 flex-col items-center gap-4 px-4 pt-6 text-center">
      <span className={cn('mt-6 flex size-24 items-center justify-center rounded-full', TINT)}>
        <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
          <Check className="size-9" strokeWidth={3} />
        </span>
      </span>
      <div>
        <h2 className="m-0 text-[22px] font-bold leading-7">{t('order_placed_title')}</h2>
        <p className="m-0 mt-1 text-[15px] leading-5 text-muted-foreground">{t('order_placed_sub', { name: info.name })}</p>
      </div>
      <div className={cn(CARD, 'grid w-full max-w-md grid-cols-2 divide-x p-4 text-left')}>
        <div className="min-w-0 pr-3">
          <p className="m-0 text-[13px] text-muted-foreground">{t('order_number_label')}</p>
          <p className="m-0 truncate text-[15px] font-bold">#{confirmed.order.number}</p>
        </div>
        <div className="min-w-0 pl-3">
          <p className="m-0 text-[13px] text-muted-foreground">{t('total_label')}</p>
          <p className="m-0 text-[15px] font-bold tabular-nums">{formatMoney(confirmed.order.total, info.currency)}</p>
        </div>
      </div>

      <div className={cn(CARD, 'w-full max-w-md p-4 text-left text-[15px]')}>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {confirmed.order.lines.map((line, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span className="min-w-0 break-words">
                <span className="tabular-nums text-muted-foreground">{line.quantity} ×</span> {line.name}
              </span>
              <span className="shrink-0 tabular-nums">{formatMoney(line.amount, info.currency)}</span>
            </li>
          ))}
        </ul>
        {(confirmed.order.discount_amount ?? 0) > 0 || confirmed.order.fulfilment === 'Delivery' ? (
          <div className="mt-3 flex flex-col gap-1 border-t pt-3 text-[13px]">
            {(confirmed.order.discount_amount ?? 0) > 0 ? (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-300">
                <span>{t('discount_label')}</span>
                <span className="tabular-nums">-{formatMoney(confirmed.order.discount_amount!, info.currency)}</span>
              </div>
            ) : null}
            {confirmed.order.fulfilment === 'Delivery' ? (
              <div className="flex justify-between gap-2 text-muted-foreground">
                <span>{t('delivery_fee_label')}</span>
                <span className="text-right tabular-nums">
                  {orderFeeStatus(confirmed.order) === 'charged'
                    ? formatMoney(confirmed.order.shipping_fee ?? 0, info.currency)
                    : orderFeeStatus(confirmed.order) === 'free'
                      ? t('free_label')
                      : t('delivery_fee_tbc')}
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {confirmed.paymentUrl ? (
        <a
          href={confirmed.paymentUrl}
          target="_blank"
          rel="noreferrer"
          className={cn(PRIMARY_BTN, 'w-full max-w-md')}
        >
          <CreditCard className="size-5" />
          {t('pay_now')}
        </a>
      ) : info.has_qr ? (
        <div className={cn(CARD, 'flex w-full max-w-md flex-col items-center gap-2 p-4')}>
          <p className="m-0 text-[15px] font-semibold">{t('scan_qr', { scheme: info.qr_scheme || 'QR' })}</p>
          <p className="m-0 text-[13px] text-muted-foreground">{t('pay_amount', { amount: formatMoney(confirmed.order.total, info.currency) })}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- merchant payment QR from the public storefront API */}
          <img
            src={`/api/apps/public-shop/${encodeURIComponent(code)}/qr`}
            alt={t('payment_qr')}
            className="max-h-64 w-full rounded-xl bg-white object-contain p-2"
          />
          {info.bot_url ? (
            <>
              <p className="m-0 text-[13px] text-muted-foreground">{t('send_slip_hint')}</p>
              <a
                href={info.bot_url}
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
      ) : null}

      <div className="flex w-full max-w-md flex-col gap-2">
        <button
          type="button"
          onClick={() => {
            const id = confirmed.order.id;
            goTab('orders');
            setOpenOrderId(id);
          }}
          className={confirmed.paymentUrl ? SECONDARY_BTN : PRIMARY_BTN}
        >
          <Truck className="size-5" />
          {t('track_order')}
        </button>
        <button
          type="button"
          onClick={() => goTab('home')}
          className={SECONDARY_BTN}
        >
          {t('continue_shopping')}
        </button>
      </div>
    </main>
  ) : null;

  const inCheckout = tab === 'cart' && cartStep === 'checkout' && cart.length > 0;
  const showNav = !confirmed && !inCheckout;
  const showWebCartBar = browsing && !confirmed && cartCount > 0 && !detailProduct && !isInsideTelegramWebApp();
  // Cart and Checkout keep their main action in a bar fixed at the bottom.
  const showActionBar = !confirmed && tab === 'cart' && cart.length > 0;
  const navItems: NavItem<StoreTab>[] = [
    { id: 'home', label: t('nav_home'), icon: <Home className="size-[22px]" /> },
    { id: 'categories', label: t('nav_categories'), icon: <LayoutGrid className="size-[22px]" /> },
    { id: 'saved', label: t('nav_saved'), icon: <Heart className="size-[22px]" />, badge: favorites.length },
    { id: 'cart', label: t('nav_cart'), icon: <ShoppingCart className="size-[22px]" />, badge: cartCount },
    { id: 'orders', label: t('nav_orders'), icon: <Package className="size-[22px]" /> },
  ];

  const relatedProducts = detailProduct
    ? products.filter((p) => p.id !== detailProduct.id && detailProduct.category && p.category === detailProduct.category).slice(0, 10)
    : [];

  return (
    <AicserUi>
      <div className="min-h-dvh bg-background text-foreground">
        <TopNav
          brand={
            <div className="flex min-w-0 items-center gap-3">
              <button type="button" onClick={() => goTab('home')} className="flex min-w-0 items-center gap-3 text-left">
                {logo}
                <span className="flex min-w-0 items-center gap-1 text-lg font-bold"><span className="truncate">{info.name}</span>{verifiedMark}</span>
              </button>
              <button type="button" onClick={() => setShopInfoOpen(true)} aria-label={t('shop_info')} className={ICON_BTN}>
                <Info className="size-5" />
              </button>
              {currencyToggle}
            </div>
          }
          items={navItems}
          active={tab}
          onSelect={goTab}
        />
        <div
          className={cn(SHELL, 'flex min-h-dvh flex-col overflow-x-hidden lg:min-h-[calc(100dvh-73px)]')}
          style={{ paddingBottom: contentBottomPadding({ nav: showNav, cartBar: showWebCartBar, actionBar: showActionBar }) }}
        >
          {confirmationScreen ??
            (tab === 'home' ? (
              homeScreen
            ) : tab === 'categories' ? (
              categoriesScreen
            ) : tab === 'saved' ? (
              savedScreen
            ) : tab === 'cart' ? (
              cartStep === 'checkout' && cart.length > 0 ? (
                <CheckoutStep
                  info={info}
                  cart={cart}
                  money={money}
                  activeCurrency={activeCurrency}
                  s={checkoutState}
                  sessionToken={sessionToken}
                  customer={customer}
                  onBack={() => setCartStep('cart')}
                  onSubmit={handleCheckout}
                />
              ) : (
                <CartStep
                  info={info}
                  cart={cart}
                  money={money}
                  activeCurrency={activeCurrency}
                  s={checkoutState}
                  onBack={() => goTab('home')}
                  onUpdateQty={updateQty}
                  onRemove={removeItem}
                  onClear={() => {
                    if (typeof window === 'undefined' || window.confirm(t('clear_cart_confirm'))) setCart([]);
                  }}
                  onCheckout={() => {
                    setCheckoutError(null);
                    setCartStep('checkout');
                    window.scrollTo({ top: 0 });
                  }}
                  onBrowse={() => goTab('home')}
                />
              )
            ) : (
              <StorefrontOrders
                code={code}
                currency={info.currency}
                orders={orders}
                loading={ordersLoading}
                hasTokens={tokens.length > 0}
                tokenForOrder={tokenForOrder}
                error={ordersError}
                updatedAt={ordersUpdatedAt}
                telegramSignIn={tgAuth === 'failed' || tgAuth === 'pending' || (tgAuth !== 'ok' && Boolean(getInitData()))}
                signingIn={tgAuth === 'pending'}
                botUrl={info.bot_url ?? null}
                onRetry={() => void retryOrders()}
                cancellingId={cancellingId}
                openOrderId={openOrderId}
                onOpenOrder={setOpenOrderId}
                onBack={() => goTab('home')}
                onRefresh={() => void loadOrders()}
                onCancel={(id) => void handleCancelOrRefund(id)}
                onReorder={handleReorder}
                onBrowse={() => goTab('home')}
              />
            ))}

          {showWebCartBar ? (
            <CartBar label={t('view_cart', { count: cartCount })} total={showMoney(grandTotal)} onClick={() => goTab('cart')} aboveNav={showNav} topNavOnDesktop />
          ) : null}

          {showNav ? <BottomNav items={navItems} active={tab} onSelect={goTab} hideOnDesktop /> : null}

          <ProductDetailSheet
            product={detailProduct}
            info={info}
            money={money}
            favorite={detailProduct ? favoriteIds.has(detailProduct.id) : false}
            related={relatedProducts}
            onToggleFavorite={onToggleFavorite}
            onOpenProduct={setDetailProduct}
            onAdd={(p, v, q) => {
              addToCart(p, v, q);
              setDetailProduct(null);
            }}
            onBuyNow={(p, v, q) => {
              addToCart(p, v, q);
              setDetailProduct(null);
              goTab('cart');
            }}
            onClose={() => setDetailProduct(null)}
          />

          {/* Filters */}
          <Sheet open={filterOpen} onOpenChange={setFilterOpen}>
            <SheetContent
              side="bottom"
              showCloseButton={false}
              aria-describedby={undefined}
              className="mx-auto flex max-h-[88dvh] w-full max-w-xl flex-col gap-6 overflow-y-auto rounded-t-3xl border-0 bg-background p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="flex items-center justify-between gap-2">
                <SheetTitle className="m-0 text-lg font-bold leading-6">{t('filters')}</SheetTitle>
                <button type="button" onClick={() => setFilterOpen(false)} aria-label={t('close')} className={ICON_BTN}>
                  <X className="size-5" />
                </button>
              </div>
              {info.categories.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <p className="m-0 text-[15px] font-semibold">{t('category_label')}</p>
                  <div className="flex flex-wrap gap-2">
                    {['', ...info.categories].map((cat) => (
                      <button
                        key={cat || '__all'}
                        type="button"
                        aria-pressed={category === cat}
                        onClick={() => setCategory(cat)}
                        className={chipClass(category === cat)}
                      >
                        {cat || t('all_categories')}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="flex flex-col gap-2">
                <label htmlFor="sf-max-price" className="m-0 text-[15px] font-semibold">
                  {t('max_price', { currency: info.currency })}
                </label>
                <Input
                  id="sf-max-price"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  placeholder={t('any_price')}
                  className="h-12 w-full rounded-xl text-[15px]"
                />
              </div>
              <label className={cn(CARD, 'flex min-h-12 items-center justify-between gap-3 px-4')}>
                <span className="text-[15px] font-semibold">{t('in_stock_only')}</span>
                <Switch checked={inStockOnly} onCheckedChange={setInStockOnly} aria-label={t('in_stock_only')} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCategory('');
                    setInStockOnly(false);
                    setMaxPrice('');
                  }}
                  className={SECONDARY_BTN}
                >
                  {t('reset')}
                </button>
                <button
                  type="button"
                  onClick={() => setFilterOpen(false)}
                  className={PRIMARY_BTN}
                >
                  {t('show_results')}
                </button>
              </div>
            </SheetContent>
          </Sheet>

          {/* Shop info */}
          <Sheet open={shopInfoOpen} onOpenChange={setShopInfoOpen}>
            <SheetContent
              side="bottom"
              showCloseButton={false}
              aria-describedby={undefined}
              className="mx-auto flex max-h-[88dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-t-3xl border-0 bg-background p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="flex items-center gap-3">
                {logo}
                <div className="min-w-0 flex-1">
                  <SheetTitle className="m-0 flex items-center gap-1 text-lg font-bold leading-6">
                    <span className="truncate">{info.name}</span>
                    {verifiedMark}
                  </SheetTitle>
                  {info.brand?.tagline ? <p className="m-0 text-[13px] text-muted-foreground">{info.brand.tagline}</p> : null}
                </div>
                <button type="button" onClick={() => setShopInfoOpen(false)} aria-label={t('close')} className={ICON_BTN}>
                  <X className="size-5" />
                </button>
              </div>
              <ul className={cn(CARD, 'm-0 flex list-none flex-col divide-y p-0 text-[15px] leading-5')}>
                {(
                  [
                  info.address ? { icon: <MapPin className="size-4" />, text: info.address } : null,
                  info.opening_hours ? { icon: <Clock className="size-4" />, text: info.opening_hours } : null,
                  { icon: <Truck className="size-4" />, text: [...deliveryBits, info.delivers ? info.delivery_note : null].filter(Boolean).join(' · ') },
                  info.phone
                    ? {
                        icon: <Phone className="size-4" />,
                        text: (
                          <a href={`tel:${info.phone}`} className={cn('font-medium', ACCENT_TEXT)}>
                            {info.phone}
                          </a>
                        ),
                      }
                    : null,
                  info.online_payments || info.has_qr
                    ? {
                        icon: <CreditCard className="size-4" />,
                        text: [info.online_payments ? t('pay_online') : null, info.has_qr ? t('pay_qr', { scheme: info.qr_scheme || 'QR' }) : null]
                          .filter(Boolean)
                          .join(' · '),
                      }
                    : null,
                  ] as Array<{ icon: React.ReactElement; text: React.ReactNode } | null>
                )
                  .filter((row): row is { icon: React.ReactElement; text: React.ReactNode } => Boolean(row))
                  .map((row, i) => (
                    <li key={i} className="flex items-start gap-3 px-4 py-3">
                      <span className={cn('mt-0.5 shrink-0', ACCENT_TEXT)}>{row.icon}</span>
                      <span className="min-w-0 break-words">{row.text}</span>
                    </li>
                  ))}
              </ul>
              {info.bot_url ? (
                <a
                  href={info.bot_url}
                  target="_blank"
                  rel="noreferrer"
                  className={PRIMARY_BTN}
                >
                  <MessageCircle className="size-5" />
                  {t('chat_with_shop')}
                </a>
              ) : null}
              {customer?.name ? <p className="m-0 text-center text-[13px] text-muted-foreground">{t('signed_in_as', { name: customer.name })}</p> : null}
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </AicserUi>
  );
}
