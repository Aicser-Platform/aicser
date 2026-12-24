/**
 * Buyer storefront (/tg/s/[code], /store/[code]): shared types, the public-shop API client and the small pure
 * helpers the screens use (money, cart keys, order progress, favourites and recent searches kept on the device).
 */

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
  /** The same price in the shop's second currency (e.g. KHR) — not a compare-at price. */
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
  /** "charged" (a fee is set) or "to_confirm" (0/empty: the shop confirms the fee); null when the shop doesn't deliver. */
  delivery_fee_status?: DeliveryFeeStatus | null;
  free_delivery_over?: number | null;
  delivery_eta?: string | null;
  opening_hours?: string | null;
  address?: string | null;
  qr_scheme?: string | null;
  has_qr: boolean;
  online_payments: boolean;
  categories: string[];
  /** The owner's picture for a category, or a product photo from it. */
  category_images?: Record<string, string>;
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

/**
 * What a delivery fee of 0 means. The merchant's delivery_fee defaults to 0, so 0 is never shown as "Free" unless the
 * order reached the owner's free-delivery threshold: "to_confirm" is a fee the shop confirms with the buyer.
 */
export type DeliveryFeeStatus = 'none' | 'charged' | 'free' | 'to_confirm';

export type CheckoutQuote = {
  subtotal: number;
  fulfilment?: 'Pickup' | 'Delivery';
  shipping_fee: number;
  shipping_fee_status?: DeliveryFeeStatus;
  free_delivery_over: number | null;
  amount_to_free: number;
  eta: string | null;
  discount: number;
  promo_code: string | null;
  promo_error: string | null;
  grand_total: number;
  problems: string[];
};

export type PlacedOrder = {
  id: string;
  number: string;
  status: string;
  paid: string;
  fulfilment: string;
  subtotal?: number;
  shipping_fee?: number;
  shipping_fee_status?: DeliveryFeeStatus;
  discount_amount?: number;
  tax_amount?: number;
  total: number;
  ordered_on?: string;
  courier?: string | null;
  tracking_code?: string | null;
  tracking_url?: string | null;
  tracking_status?: string | null;
  refund_status?: string | null;
  lines: Array<{ product_id: string; name: string; variant?: string | null; quantity: number; price: number; amount: number }>;
  payment_url?: string | null;
  /** Set on marketplace lists, where orders from several shops share one screen. */
  shop_code?: string;
  shop_name?: string;
  shop_logo_url?: string | null;
  currency?: string;
};

export type CustomerProfile = {
  id: string;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  telegram_id?: string | null;
};

type TgWebApp = {
  initData?: string;
  initDataUnsafe?: { start_param?: string };
  ready?: () => void;
  expand?: () => void;
};

export function getTgWebApp(): TgWebApp | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
}

/** Where this tab keeps Telegram's initData once seen (sessionStorage: this Mini App visit only, like Telegram's SDK). */
export const INIT_DATA_KEY = 'aicser.tg.initData';
/** Telegram's own SDK keeps the launch parameters here (telegram-web-app.js, sessionStorage). */
const TG_SDK_PARAMS_KEY = '__telegram__initParams';

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function launchParams(): URLSearchParams {
  // Telegram puts tgWebAppData (and tgWebAppStartParam) after #; some clients put them in the query instead.
  const out = new URLSearchParams(window.location.hash.slice(1));
  new URLSearchParams(window.location.search).forEach((v, k) => {
    if (k.startsWith('tgWebApp') && !out.has(k)) out.set(k, v);
  });
  return out;
}

function fromSdkStorage(field: string): string | null {
  const raw = readSession(TG_SDK_PARAMS_KEY);
  if (!raw) return null;
  try {
    const v = (JSON.parse(raw) as Record<string, unknown>)[field];
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

/**
 * Telegram's signed initData, however the page was opened: the URL Telegram launched (#tgWebAppData), the WebApp
 * SDK, or what an earlier page of this Mini App visit saw — following a link (marketplace → store) loads a new page
 * without the #tgWebAppData part, so the first sighting is kept in sessionStorage.
 */
export function getInitData(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const found =
      launchParams().get('tgWebAppData') ||
      getTgWebApp()?.initData ||
      readSession(INIT_DATA_KEY) ||
      fromSdkStorage('tgWebAppData') ||
      null;
    if (found) {
      try {
        window.sessionStorage.setItem(INIT_DATA_KEY, found);
      } catch {
        // storage unavailable: this page still has it
      }
    }
    return found;
  } catch {
    return null;
  }
}

/** The Mini App's start parameter (t.me/<bot>/<app>?startapp=<code>), from the SDK, the launch URL or initData. */
export function getStartParam(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const fromSdk = getTgWebApp()?.initDataUnsafe?.start_param;
    if (fromSdk) return fromSdk.trim() || null;
    const params = launchParams();
    const direct = params.get('tgWebAppStartParam') || fromSdkStorage('tgWebAppStartParam');
    if (direct) return direct.trim() || null;
    const initData = getInitData();
    return initData ? new URLSearchParams(initData).get('start_param')?.trim() || null : null;
  } catch {
    return null;
  }
}

/** The store code a start parameter names ("k5yoyu99" or "s_k5yoyu99"), or null ("market", empty, malformed). */
export function storeCodeFromStartParam(param: string | null | undefined): string | null {
  const raw = (param || '').trim();
  const clean = raw.startsWith('s_') ? raw.slice(2) : raw;
  return /^[a-zA-Z0-9_-]{4,24}$/.test(clean) && clean.toLowerCase() !== 'market' ? clean : null;
}

/** Resolves once Telegram's WebApp SDK has loaded (or after `timeoutMs`, outside Telegram). */
export function waitForTelegramSdk(timeoutMs = 1500): Promise<TgWebApp | undefined> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(undefined);
    const started = Date.now();
    const tick = () => {
      const tg = getTgWebApp();
      if (tg || Date.now() - started >= timeoutMs) return resolve(tg);
      window.setTimeout(tick, 50);
    };
    tick();
  });
}

/** Currencies with no minor unit (same list as the server's shop_money.ZERO_DECIMALS). */
const ZERO_DECIMALS = new Set(['KHR', 'VND', 'IDR', 'LAK', 'JPY', 'KRW', 'CLP', 'PYG', 'UGX', 'RWF']);
/** Symbols shown instead of the ISO code; `suffix` ones follow the amount ("6,150៛"). */
const SYMBOLS: Record<string, { sign: string; suffix?: boolean }> = {
  USD: { sign: '$' },
  EUR: { sign: '€' },
  GBP: { sign: '£' },
  THB: { sign: '฿' },
  KHR: { sign: '៛', suffix: true },
  VND: { sign: '₫', suffix: true },
};

export function currencyDecimals(currency: string): number {
  return ZERO_DECIMALS.has((currency || '').toUpperCase()) ? 0 : 2;
}

/** Rounds to the currency's smallest unit (whole riel, cents for dollars). */
export function roundMoney(amount: number, currency: string): number {
  const f = 10 ** currencyDecimals(currency);
  return Math.round((amount + Number.EPSILON) * f) / f;
}

/** "$1.50", "6,150៛", "12.00 MYR": grouping is always en-US so digits never switch script with the page locale. */
export function formatMoney(amount: number, currency: string): string {
  const cur = (currency || 'USD').toUpperCase();
  const decimals = currencyDecimals(cur);
  const formatted = roundMoney(amount, cur).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const sym = SYMBOLS[cur];
  if (!sym) return `${formatted} ${cur}`;
  return sym.suffix ? `${formatted}${sym.sign}` : `${sym.sign}${formatted}`;
}

/**
 * The same amount in the shop's second currency, or null when it can't be shown honestly.
 * An explicit shelf price wins; otherwise the book amount is converted with `fx_rate`, which the server defines as
 * book-currency units for 1 unit of the second currency (so second = book / rate). A result that rounds to nothing
 * for a positive price (a rate entered the wrong way round) is hidden rather than shown as "≈ 0".
 */
export function secondaryAmount(
  bookAmount: number,
  info: Pick<StorefrontInfo, 'currency' | 'second_currency' | 'fx_rate'> | null | undefined,
  explicitAlt?: number | null,
  explicitAltCcy?: string | null,
): { amount: number; currency: string } | null {
  const second = (info?.second_currency || '').toUpperCase();
  if (!second || second === (info?.currency || '').toUpperCase()) return null;
  if (explicitAlt != null && explicitAlt > 0 && (!explicitAltCcy || explicitAltCcy.toUpperCase() === second)) {
    return { amount: roundMoney(explicitAlt, second), currency: second };
  }
  const rate = info?.fx_rate;
  if (!rate || !(rate > 0)) return null;
  const converted = roundMoney(bookAmount / rate, second);
  if (bookAmount > 0 && converted <= 0) return null;
  return { amount: converted, currency: second };
}

export function cartKey(productId: string, variant?: string): string {
  return variant ? `${productId}::${variant}` : productId;
}

/** Unit price of a product, or of one of its variants (never below zero, rounded to cents). */
export function unitPrice(product: Pick<StorefrontProduct, 'price'>, variant?: Pick<VariantOption, 'price_delta'> | null): number {
  return Math.max(0, Math.round((product.price + (variant?.price_delta ?? 0)) * 100) / 100);
}

/** The lowest price a product sells for, and whether its options cost different amounts ("From $1.00"). */
export function fromPrice(product: Pick<StorefrontProduct, 'price' | 'variants'>): { price: number; varies: boolean } {
  const all = product.variants ?? [];
  if (!all.length) return { price: product.price, varies: false };
  const open = all.filter((v) => !variantSoldOut(v));
  const prices = (open.length ? open : all).map((v) => unitPrice(product, v));
  const price = Math.min(...prices);
  return { price, varies: prices.some((x) => x !== price) };
}

const COLOURS: Record<string, string> = {
  black: '#1a1a1a', white: '#ffffff', grey: '#8a8d91', gray: '#8a8d91', silver: '#c4c7cb', red: '#c62828', maroon: '#6d1b1b', burgundy: '#6b1f2e',
  pink: '#f19ab5', orange: '#ef7d22', yellow: '#f5cc27', gold: '#c9a24b', green: '#2e7d46', olive: '#6b6f34', mint: '#a6dcc4', teal: '#127c78',
  blue: '#2563c9', navy: '#1c2a4f', 'sky blue': '#86c5ee', 'light blue': '#a7d3f2', 'dark blue': '#1d3168', 'dark green': '#1d4a2c', purple: '#7441a8',
  violet: '#7441a8', lavender: '#c3b3e6', brown: '#73492d', beige: '#dcc7a6', cream: '#f4ead2', khaki: '#b7a673', tan: '#cba777',
  ខ្មៅ: '#1a1a1a', ស: '#ffffff', ប្រផេះ: '#8a8d91', ក្រហម: '#c62828', ផ្កាឈូក: '#f19ab5', ទឹកក្រូច: '#ef7d22', លឿង: '#f5cc27', បៃតង: '#2e7d46',
  ខៀវ: '#2563c9', ស្វាយ: '#7441a8', ត្នោត: '#73492d',
};
/** The colour a label names, or null. */
export const colourOf = (label: string): string | null => COLOURS[label.trim().toLowerCase().replace(/^ពណ៌\s*/, '')] ?? null;

export type OptionGroup = { kind: 'size' | 'colour' | 'other'; values: string[] };
const SIZE = /^(\d?x{0,4}[sl]|m|small|medium|large|(extra|x)[ -](small|large)|(free|one)[ -]?size|[2-5]\d(\.5)?)$/i;

/** One label as its parts: "M / Red" is a size and a colour; "1/2 kg" stays whole. */
function partsOf(variants: VariantOption[]): string[][] {
  for (const by of [/\s+\/\s+/, /\//]) {
    const parts = variants.map((v) => v.label.split(by).map((x) => x.trim()));
    const paired = parts.every((p) => p.length === 2 && p[0] && p[1]);
    // Without spaces around it the slash only separates when one side is always a colour.
    if (paired && (by.source.includes('+') || [0, 1].some((i) => parts.every((p) => colourOf(p[i]))))) return parts;
  }
  return variants.map((v) => [v.label]);
}

/** What the buyer chooses: one list, or two (size and colour) when every option names both. */
export function optionGroups(variants: VariantOption[] | undefined): OptionGroup[] {
  if (!variants?.length) return [];
  const parts = partsOf(variants);
  return parts[0].map((_, i) => {
    const values = [...new Set(parts.map((p) => p[i]))];
    return { values, kind: values.every(colourOf) ? 'colour' : values.every((v) => SIZE.test(v)) ? 'size' : 'other' };
  });
}

/** The option picked, once every group has a choice. */
export function pickedOption(variants: VariantOption[], groups: OptionGroup[], picks: (string | null)[]): VariantOption | undefined {
  const parts = partsOf(variants);
  return groups.length ? variants.find((_, i) => groups.every((_g, gi) => parts[i][gi] === picks[gi])) : undefined;
}

/** ok: can be had with the other choice; other: only with a different one; sold_out: not at all. */
export function optionState(variants: VariantOption[], groups: OptionGroup[], picks: (string | null)[], group: number, value: string): 'ok' | 'other' | 'sold_out' {
  const parts = partsOf(variants);
  const open = parts.filter((p, i) => p[group] === value && !variantSoldOut(variants[i]));
  if (!open.length) return 'sold_out';
  return open.some((p) => groups.every((_g, gi) => gi === group || !picks[gi] || p[gi] === picks[gi])) ? 'ok' : 'other';
}

/** The choices after a tap: one that can't be combined with the other choice clears it, so nobody gets stuck. */
export function pickOption(variants: VariantOption[], groups: OptionGroup[], picks: (string | null)[], group: number, value: string): (string | null)[] {
  const keep = optionState(variants, groups, picks, group, value) === 'ok';
  return groups.map((_g, gi) => (gi === group ? value : keep ? picks[gi] ?? null : null));
}

export function variantSoldOut(v: VariantOption): boolean {
  return v.stock !== null && v.stock <= 0;
}

/** A failed public-shop call, with its HTTP status (401: the session token was refused or missing). */
export class ShopApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ShopApiError';
    this.status = status;
  }
}

export function isAuthError(e: unknown): boolean {
  return e instanceof ShopApiError && e.status === 401;
}

/**
 * The public-shop API. The session token goes in the X-Shop-Session header and also as `token` in the query: the
 * app host's /api proxy forwards only a fixed list of request headers and drops X-Shop-Session (which is why every
 * GET /orders came back 401 while guest orders, sent without a token, went through).
 */
export async function shopFetch<T>(path: string, init?: RequestInit, sessionToken?: string | null): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
  if (init?.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  let url = `/api/apps/public-shop/${path}`;
  if (sessionToken) {
    headers['X-Shop-Session'] = sessionToken;
    url += `${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(sessionToken)}`;
  }
  const res = await fetch(url, { ...init, headers, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const body = data as { detail?: unknown; message?: unknown };
    const msg = typeof body.detail === 'string' ? body.detail : typeof body.message === 'string' ? body.message : '';
    throw new ShopApiError(msg || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

// ── Buyer session tokens (this device) ────────────────────────────────────────────────────────────

/**
 * Every token this device holds for a shop, newest first: the Telegram session and each guest checkout's token (a
 * guest order belongs to the customer that checkout created, so My orders asks with each token and merges).
 */
export const shopTokensKey = (code: string) => `aicser_shop_tokens_${code}`;
/** The single token earlier versions kept. */
export const legacySessionKey = (code: string) => `aicser_shop_sess_${code}`;
export const MAX_SHOP_TOKENS = 5;

export function readShopTokens(code: string): string[] {
  const list = readJson<unknown>(shopTokensKey(code), []);
  const tokens = Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string' && t.includes('.')) : [];
  try {
    const legacy = typeof window !== 'undefined' ? window.localStorage.getItem(legacySessionKey(code)) : null;
    if (legacy && legacy.includes('.') && !tokens.includes(legacy)) tokens.push(legacy);
  } catch {
    // storage unavailable
  }
  return tokens.slice(0, MAX_SHOP_TOKENS);
}

function writeShopTokens(code: string, tokens: string[]): void {
  writeJson(shopTokensKey(code), tokens.slice(0, MAX_SHOP_TOKENS));
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(legacySessionKey(code));
  } catch {
    // storage unavailable
  }
}

/** Puts the token first (the one checkout uses) and returns the new list. */
export function rememberShopToken(code: string, token: string): string[] {
  const next = [token, ...readShopTokens(code).filter((t) => t !== token)].slice(0, MAX_SHOP_TOKENS);
  writeShopTokens(code, next);
  return next;
}

/** Drops tokens the server refused (expired or signed with another key) and returns what is left. */
export function forgetShopTokens(code: string, refused: string[]): string[] {
  const next = readShopTokens(code).filter((t) => !refused.includes(t));
  writeShopTokens(code, next);
  return next;
}

/** Orders from several tokens as one list: each order once (the newest copy), newest first. */
export function mergeOrders<T extends Pick<PlacedOrder, 'id' | 'ordered_on' | 'number'>>(lists: T[][]): T[] {
  const byId = new Map<string, T>();
  for (const list of lists) for (const o of list) if (!byId.has(o.id)) byId.set(o.id, o);
  return [...byId.values()].sort(
    (a, b) =>
      String(b.ordered_on || '').localeCompare(String(a.ordered_on || '')) ||
      String(b.number || '').localeCompare(String(a.number || ''), undefined, { numeric: true }),
  );
}

// ── Orders ────────────────────────────────────────────────────────────────────────────────────────

export const ORDER_STEPS = ['New', 'Accepted', 'Ready', 'Delivered'] as const;

/** Index of the order's status on ORDER_STEPS, or -1 (Cancelled, or a status the timeline doesn't show). */
export function orderStepIndex(status: string): number {
  return ORDER_STEPS.indexOf(status as (typeof ORDER_STEPS)[number]);
}

export type OrderFilter = 'all' | 'active' | 'completed' | 'cancelled';

export function orderBucket(order: Pick<PlacedOrder, 'status'>): Exclude<OrderFilter, 'all'> {
  if (order.status === 'Cancelled') return 'cancelled';
  if (order.status === 'Delivered') return 'completed';
  return 'active';
}

export function filterOrders<T extends Pick<PlacedOrder, 'status'>>(orders: T[], filter: OrderFilter): T[] {
  return filter === 'all' ? orders : orders.filter((o) => orderBucket(o) === filter);
}

// ── Delivery ──────────────────────────────────────────────────────────────────────────────────────

/** Share (0–1) of the free-delivery threshold already in the cart, or null when the shop has no threshold. */
export function freeDeliveryProgress(subtotal: number, threshold: number | null | undefined): number | null {
  if (threshold == null || !(threshold > 0)) return null;
  return Math.max(0, Math.min(1, subtotal / threshold));
}

/**
 * How the shop's delivery fee reads before checkout: "fee" with its amount, "to_confirm" (0 or empty is the field's
 * default, not a promise), or "pickup_only". Never plain "free": that only comes from the owner's threshold.
 */
export function deliveryFeeKind(info: Pick<StorefrontInfo, 'delivers' | 'delivery_fee' | 'delivery_fee_status'>): 'pickup_only' | 'fee' | 'to_confirm' {
  if (!info.delivers) return 'pickup_only';
  if (info.delivery_fee_status === 'charged' || (info.delivery_fee_status == null && (info.delivery_fee ?? 0) > 0)) return 'fee';
  return 'to_confirm';
}

/** A delivery order's fee as the buyer should read it, from the quote/order status (older servers: from the amount). */
export function orderFeeStatus(o: { fulfilment?: string; shipping_fee?: number; shipping_fee_status?: DeliveryFeeStatus }): DeliveryFeeStatus {
  if (o.shipping_fee_status) return o.shipping_fee_status;
  if (o.fulfilment && o.fulfilment !== 'Delivery') return 'none';
  return (o.shipping_fee ?? 0) > 0 ? 'charged' : 'to_confirm';
}

// ── Favourites & recent searches (this device only) ───────────────────────────────────────────────

/** What a saved product remembers, so the Saved screen shows it before the catalogue has loaded it again. */
export type FavoriteProduct = Pick<
  StorefrontProduct,
  'id' | 'name' | 'price' | 'alt_price' | 'alt_currency' | 'unit' | 'category' | 'photo_url' | 'in_stock' | 'left' | 'variants' | 'description' | 'video_url'
>;

export const favoritesKey = (code: string) => `aicser_shop_favs_${code}`;
export const recentSearchesKey = (code: string) => `aicser_shop_recent_${code}`;
export const MAX_FAVORITES = 60;
export const MAX_RECENT_SEARCHES = 8;

function readJson<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // private window or full storage: the list just isn't remembered
  }
}

export function toFavorite(p: StorefrontProduct): FavoriteProduct {
  return {
    id: p.id,
    name: p.name,
    price: p.price,
    alt_price: p.alt_price ?? null,
    alt_currency: p.alt_currency ?? null,
    unit: p.unit,
    category: p.category ?? null,
    photo_url: p.photo_url ?? null,
    in_stock: p.in_stock,
    left: p.left,
    variants: p.variants,
    description: p.description ?? null,
    video_url: p.video_url ?? null,
  };
}

/** Adds the product to the front of the list, or removes it when already saved. */
export function toggleFavorite(list: FavoriteProduct[], product: StorefrontProduct): FavoriteProduct[] {
  if (list.some((f) => f.id === product.id)) return list.filter((f) => f.id !== product.id);
  return [toFavorite(product), ...list].slice(0, MAX_FAVORITES);
}

/** Saved products, refreshed with the catalogue's current copy (price, stock) when it has been loaded. */
export function mergeFavorites(list: FavoriteProduct[], fresh: StorefrontProduct[]): StorefrontProduct[] {
  const byId = new Map(fresh.map((p) => [p.id, p]));
  return list.map((f) => byId.get(f.id) ?? ({ ...f, unit: f.unit || 'each' } as StorefrontProduct));
}

export function readFavorites(code: string): FavoriteProduct[] {
  const list = readJson<unknown>(favoritesKey(code), []);
  return Array.isArray(list) ? (list.filter((f) => f && typeof f === 'object' && typeof (f as FavoriteProduct).id === 'string') as FavoriteProduct[]) : [];
}

export function writeFavorites(code: string, list: FavoriteProduct[]): void {
  writeJson(favoritesKey(code), list.slice(0, MAX_FAVORITES));
}

/** Puts the search first (case-insensitive de-duplication), keeping the newest MAX_RECENT_SEARCHES. */
export function pushRecentSearch(list: string[], query: string): string[] {
  const q = query.trim().slice(0, 60);
  if (q.length < 2) return list;
  return [q, ...list.filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(0, MAX_RECENT_SEARCHES);
}

export function readRecentSearches(code: string): string[] {
  const list = readJson<unknown>(recentSearchesKey(code), []);
  return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string').slice(0, MAX_RECENT_SEARCHES) : [];
}

export function writeRecentSearches(code: string, list: string[]): void {
  writeJson(recentSearchesKey(code), list.slice(0, MAX_RECENT_SEARCHES));
}

/** First letter or digit of a name, upper-cased, for photo placeholders and category tiles ('' when it has none). */
export function nameInitial(name: string | null | undefined): string {
  const m = (name || '').match(/[\p{L}\p{N}]/u);
  return m ? m[0].toLocaleUpperCase() : '';
}

/**
 * Avatar initials: first letters of the first two words ("Aiser Test Store" → "AT"), or the first two letters of a
 * single word ("Aicser" → "AI"). Words without a letter or digit ("&", "-") are skipped.
 */
export function initials(name: string | null | undefined): string {
  const words = (name || '')
    .trim()
    .split(/\s+/)
    .map((w) => Array.from(w.replace(/^[^\p{L}\p{N}]+/u, '')))
    .filter((chars) => chars.length > 0);
  if (words.length === 0) return '?';
  const out = words.length === 1 ? words[0].slice(0, 2).join('') : words[0][0] + words[1][0];
  return out.toLocaleUpperCase();
}

// ── Layout ────────────────────────────────────────────────────────────────────────────────────────

/** Heights (px) of the fixed bars at the bottom of the storefront screens. */
export const BOTTOM_BARS = { nav: 64, cartBar: 56, actionBar: 72, breathing: 16 } as const;

/**
 * Bottom padding for the scrolling content so its last row clears whatever is fixed at the bottom: the tab bar, the
 * floating "View cart" bar, a sticky action bar (Checkout / Place order) and the phone's safe-area inset.
 */
export function contentBottomPadding(bars: { nav?: boolean; cartBar?: boolean; actionBar?: boolean }): string {
  const px =
    (bars.nav ? BOTTOM_BARS.nav : 0) +
    (bars.cartBar ? BOTTOM_BARS.cartBar : 0) +
    (bars.actionBar ? BOTTOM_BARS.actionBar : 0) +
    BOTTOM_BARS.breathing;
  return `calc(${px}px + env(safe-area-inset-bottom))`;
}
