import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cartTotalsLabel,
  groupCartByShop,
  isMarketSort,
  marketCartKey,
  readKnownShops,
  rememberKnownShops,
  shopFeeStatus,
  shopFromSearch,
  type MarketCartItem,
} from './marketplaceLib';

const item = (over: Partial<MarketCartItem>): MarketCartItem => ({
  key: 'k',
  vendor_code: 'aaaa1111',
  vendor_name: 'A',
  currency: 'USD',
  product_id: 'p',
  name: 'Water',
  unit_price: 0.5,
  quantity: 1,
  ...over,
});

describe('market cart', () => {
  it('groups by shop in the order shops were added, with subtotals and counts', () => {
    const groups = groupCartByShop([
      item({ key: '1', vendor_code: 'b', vendor_name: 'B', unit_price: 2, quantity: 2 }),
      item({ key: '2', vendor_code: 'a', vendor_name: 'A', unit_price: 0.5, quantity: 3 }),
      item({ key: '3', vendor_code: 'b', vendor_name: 'B', unit_price: 1.1, quantity: 1 }),
    ]);
    expect(groups.map((g) => g.code)).toEqual(['b', 'a']);
    expect(groups[0].subtotal).toBe(5.1);
    expect(groups[0].count).toBe(3);
    expect(groups[1].subtotal).toBe(1.5);
  });

  it('never adds two currencies together', () => {
    expect(cartTotalsLabel([item({ unit_price: 2, quantity: 1 }), item({ currency: 'KHR', unit_price: 4000, quantity: 2 })])).toBe('$2.00 + 8,000៛');
  });

  it('keys carry the shop and the option', () => {
    expect(marketCartKey('shop', 'p1')).toBe('shop::p1');
    expect(marketCartKey('shop', 'p1', 'Large')).toBe('shop::p1::Large');
  });
});

describe('delivery line', () => {
  const delivers = { delivers: true, delivery_fee: 0, delivery_fee_status: 'to_confirm' as const };
  it('a 0/unset fee is for the shop to confirm, never free', () => {
    expect(shopFeeStatus('Delivery', delivers)).toBe('to_confirm');
    expect(shopFeeStatus('Delivery', delivers, { shipping_pay: 0, fulfilment: 'Delivery' })).toBe('to_confirm');
  });
  it('the quote decides once it has arrived', () => {
    expect(shopFeeStatus('Delivery', delivers, { shipping_fee_status: 'free', shipping_pay: 0 })).toBe('free');
    expect(shopFeeStatus('Delivery', { delivers: true, delivery_fee: 1.5 })).toBe('charged');
  });
  it('pickup, or a shop that does not deliver, has no delivery line', () => {
    expect(shopFeeStatus('Pickup', delivers)).toBe('none');
    expect(shopFeeStatus('Delivery', { delivers: false, delivery_fee: 2 })).toBe('none');
  });
});

// In-memory Web Storage: jsdom's is not always there (Node 25+ ships its own, turned off for tests).
function memoryStorage(): Storage {
  const mem = new Map<string, string>();
  return {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  };
}
const realLocal = Object.getOwnPropertyDescriptor(window, 'localStorage');
beforeAll(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true });
});
afterAll(() => {
  if (realLocal) Object.defineProperty(window, 'localStorage', realLocal);
});

describe('known shops and links', () => {
  beforeEach(() => window.localStorage.clear());

  it('remembers shops newest first without duplicates', () => {
    rememberKnownShops([{ code: 'a', name: 'A', currency: 'USD' }]);
    rememberKnownShops([{ code: 'b', name: 'B', currency: 'KHR' }, { code: 'a', name: 'A2', currency: 'USD' }]);
    expect(readKnownShops().map((s) => `${s.code}:${s.name}`)).toEqual(['b:B', 'a:A2']);
  });

  it('reads ?shop=<code> and the sort names', () => {
    expect(shopFromSearch('?shop=k5yoyu99')).toBe('k5yoyu99');
    expect(shopFromSearch('?shop=../x')).toBeNull();
    expect(isMarketSort('newest')).toBe(true);
    expect(isMarketSort('cheapest')).toBe(false);
  });
});
