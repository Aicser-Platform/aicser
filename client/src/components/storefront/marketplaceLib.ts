/**
 * Aicser Market (/tg/m): types and the small pure helpers behind buying from several shops at once — a cart grouped
 * by shop, each shop's delivery line read honestly from the quote, and which shops this device has orders with.
 */
import { formatMoney, type DeliveryFeeStatus, type VariantOption } from './storefrontLib';

export type MarketVendor = {
  code: string;
  name: string;
  verified?: boolean;
  currency: string;
  currencies?: string[];
  delivers: boolean;
  delivery_fee: number;
  delivery_fee_status?: DeliveryFeeStatus | null;
  free_delivery_over?: number | null;
  delivery_eta?: string | null;
  delivery_note?: string | null;
  opening_hours?: string | null;
  pickup_address?: string | null;
  address?: string | null;
  has_qr?: boolean;
  qr_scheme?: string | null;
  online_payments?: boolean;
  logo_url?: string | null;
  bot_url?: string | null;
  store_path?: string;
  products?: number;
};

export type MarketItem = {
  id: string;
  name: string;
  price: number;
  currency: string;
  unit?: string | null;
  category?: string | null;
  description?: string | null;
  photo_url?: string | null;
  video_url?: string | null;
  variants?: VariantOption[];
  in_stock: boolean | null;
  left?: number | null;
  vendor_code: string;
  vendor_name: string;
  vendor_verified?: boolean;
  vendor_logo_url?: string | null;
  store_path?: string;
  delivers?: boolean;
  delivery_fee?: number;
  delivery_fee_status?: DeliveryFeeStatus | null;
  free_delivery_over?: number | null;
  delivery_eta?: string | null;
  alt_price?: number | null;
  alt_currency?: string | null;
};

export type MarketCartItem = {
  key: string;
  vendor_code: string;
  vendor_name: string;
  currency: string;
  product_id: string;
  name: string;
  variant?: string;
  unit_price: number;
  quantity: number;
  currencies?: string[];
  photo_url?: string | null;
};

export type MarketQuoteShop = {
  vendor_code: string;
  vendor_name?: string;
  pay_currency: string;
  book_currency: string;
  subtotal_pay: number;
  shipping_pay: number;
  total_pay: number;
  eta?: string | null;
  amount_to_free?: number;
  currencies?: string[];
  fulfilment?: 'Pickup' | 'Delivery';
  free_delivery_over?: number | null;
  delivers?: boolean;
  shipping_fee_status?: DeliveryFeeStatus;
};

export type MarketQuote = {
  shops: MarketQuoteShop[];
  by_currency: { currency: string; total: number }[];
  problems: string[];
};

/** One shop's order as checkout returns it, with how to pay that shop. */
export type MarketPlacedOrder = {
  vendor_code: string;
  vendor_name: string;
  order_id: string;
  number: string;
  status?: string;
  paid?: string;
  currency: string;
  pay_currency?: string;
  pay_total?: number;
  subtotal?: number;
  shipping_fee?: number;
  shipping_fee_status?: DeliveryFeeStatus;
  total: number;
  fulfilment: 'Pickup' | 'Delivery';
  lines?: Array<{ product_id: string; name: string; quantity: number; price: number; amount: number }>;
  payment_url?: string | null;
  online_payments?: boolean;
  has_qr?: boolean;
  qr_scheme?: string | null;
  qr_url?: string | null;
  bot_url?: string | null;
  session_token?: string;
};

export const MARKET_SORTS = [
  ['relevance', 'sort_relevance'],
  ['price_asc', 'sort_price_low'],
  ['price_desc', 'sort_price_high'],
  ['newest', 'sort_newest'],
] as const;
export type MarketSort = (typeof MARKET_SORTS)[number][0];

export function isMarketSort(v: string | null | undefined): v is MarketSort {
  return MARKET_SORTS.some(([id]) => id === v);
}

export function marketCartKey(vendorCode: string, productId: string, variant?: string): string {
  return variant ? `${vendorCode}::${productId}::${variant}` : `${vendorCode}::${productId}`;
}

export type CartGroup = { code: string; name: string; currency: string; items: MarketCartItem[]; subtotal: number; count: number };

/** The cart as one group per shop, in the order the shops were first added. */
export function groupCartByShop(cart: MarketCartItem[]): CartGroup[] {
  const map = new Map<string, CartGroup>();
  for (const item of cart) {
    const g = map.get(item.vendor_code) ?? { code: item.vendor_code, name: item.vendor_name, currency: item.currency, items: [], subtotal: 0, count: 0 };
    g.items.push(item);
    g.subtotal = Math.round((g.subtotal + item.unit_price * item.quantity) * 100) / 100;
    g.count += item.quantity;
    map.set(item.vendor_code, g);
  }
  return Array.from(map.values());
}

/** "$2.50", or "$2.50 + 6,150៛" when the cart holds shops with different currencies (never added together). */
export function cartTotalsLabel(cart: Pick<MarketCartItem, 'currency' | 'unit_price' | 'quantity'>[]): string {
  const sums = new Map<string, number>();
  for (const i of cart) sums.set(i.currency, (sums.get(i.currency) ?? 0) + i.unit_price * i.quantity);
  return Array.from(sums.entries())
    .map(([ccy, total]) => formatMoney(total, ccy))
    .join(' + ');
}

/**
 * What a shop's delivery line says. The quote decides once it has arrived ("free" only when the owner's threshold is
 * met); before that a shop that doesn't deliver is pickup, a set fee is charged, and 0/unset is for the shop to confirm.
 * Never "free" from a 0 default.
 */
export function shopFeeStatus(
  fulfilment: 'Pickup' | 'Delivery',
  vendor: Pick<MarketVendor, 'delivers' | 'delivery_fee' | 'delivery_fee_status'> | undefined,
  quoted?: Pick<MarketQuoteShop, 'shipping_fee_status' | 'fulfilment' | 'shipping_pay'>,
): DeliveryFeeStatus {
  if (quoted?.shipping_fee_status) return quoted.shipping_fee_status;
  if (quoted?.fulfilment === 'Pickup' || fulfilment === 'Pickup' || (vendor && !vendor.delivers)) return 'none';
  if (quoted && (quoted.shipping_pay ?? 0) > 0) return 'charged';
  if (vendor?.delivery_fee_status === 'charged' || (vendor?.delivery_fee_status == null && (vendor?.delivery_fee ?? 0) > 0)) return 'charged';
  return 'to_confirm';
}

// ── Shops this device has bought from (My orders asks each of them) ─────────────────────────────────

export type KnownShop = { code: string; name: string; currency: string; logo_url?: string | null };
export const MARKET_SHOPS_KEY = 'aicser_market_shops';
export const MAX_KNOWN_SHOPS = 30;

export function readKnownShops(): KnownShop[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(MARKET_SHOPS_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list)
      ? (list.filter((s) => s && typeof s === 'object' && typeof (s as KnownShop).code === 'string') as KnownShop[]).slice(0, MAX_KNOWN_SHOPS)
      : [];
  } catch {
    return [];
  }
}

/** Puts the shops first (newest details win) and returns the new list. */
export function rememberKnownShops(shops: KnownShop[]): KnownShop[] {
  const fresh = shops.filter((s) => s.code);
  const codes = new Set(fresh.map((s) => s.code));
  const next = [...fresh, ...readKnownShops().filter((s) => !codes.has(s.code))].slice(0, MAX_KNOWN_SHOPS);
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(MARKET_SHOPS_KEY, JSON.stringify(next));
  } catch {
    // private window: the list lives for this visit
  }
  return next;
}

/** The shop a link asks for: /tg/m?shop=<code>. */
export function shopFromSearch(search: string): string | null {
  const v = new URLSearchParams(search).get('shop')?.trim() || '';
  return /^[a-zA-Z0-9_-]{4,24}$/.test(v) ? v : null;
}
