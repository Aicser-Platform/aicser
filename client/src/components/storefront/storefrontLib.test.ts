import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cartKey,
  contentBottomPadding,
  favoritesKey,
  filterOrders,
  formatMoney,
  freeDeliveryProgress,
  initials,
  MAX_RECENT_SEARCHES,
  mergeFavorites,
  nameInitial,
  orderBucket,
  orderStepIndex,
  pushRecentSearch,
  readFavorites,
  readRecentSearches,
  recentSearchesKey,
  secondaryAmount,
  toggleFavorite,
  unitPrice,
  fromPrice,
  optionGroups,
  optionState,
  pickedOption,
  pickOption,
  variantSoldOut,
  writeFavorites,
  writeRecentSearches,
  type StorefrontProduct,
} from './storefrontLib';

// An in-memory localStorage: jsdom's is not always there (Node 25+ ships its own, turned off for tests).
const mem = new Map<string, string>();
let failWrites = false;
const memoryStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => {
    if (failWrites) throw new Error('QuotaExceededError');
    mem.set(k, String(v));
  },
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: (i: number) => [...mem.keys()][i] ?? null,
  get length() {
    return mem.size;
  },
};
const realStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
beforeAll(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage, configurable: true });
});
afterAll(() => {
  if (realStorage) Object.defineProperty(window, 'localStorage', realStorage);
});

const product = (over: Partial<StorefrontProduct> = {}): StorefrontProduct => ({
  id: 'p1',
  name: 'Iced coffee',
  price: 2.5,
  alt_price: 10000,
  alt_currency: 'KHR',
  unit: 'each',
  category: 'Drinks',
  photo_url: '/photo/p1',
  in_stock: true,
  left: 4,
  ...over,
});

describe('money and cart helpers', () => {
  it('formats USD with a symbol and two decimals, riel with its sign and none', () => {
    expect(formatMoney(2.5, 'USD')).toBe('$2.50');
    expect(formatMoney(1, 'USD')).toBe('$1.00');
    expect(formatMoney(1234.5, 'USD')).toBe('$1,234.50');
    expect(formatMoney(10250.4, 'KHR')).toBe('10,250៛');
    expect(formatMoney(6150, 'khr')).toBe('6,150៛');
    expect(formatMoney(12, 'MYR')).toBe('12.00 MYR');
  });

  it('keys cart lines by product and variant', () => {
    expect(cartKey('p1')).toBe('p1');
    expect(cartKey('p1', 'Large')).toBe('p1::Large');
  });

  it('prices variants from the base price and never below zero', () => {
    expect(unitPrice({ price: 2.5 })).toBe(2.5);
    expect(unitPrice({ price: 2.5 }, { price_delta: 0.75 })).toBe(3.25);
    expect(unitPrice({ price: 1 }, { price_delta: -5 })).toBe(0);
  });

  it('treats a variant with no stock left as sold out, untracked stock as available', () => {
    expect(variantSoldOut({ sku: 'a', label: 'A', price_delta: 0, stock: 0 })).toBe(true);
    expect(variantSoldOut({ sku: 'a', label: 'A', price_delta: 0, stock: null })).toBe(false);
  });
});

describe('free delivery progress', () => {
  it('is null without a threshold and capped between 0 and 1', () => {
    expect(freeDeliveryProgress(10, null)).toBeNull();
    expect(freeDeliveryProgress(10, 0)).toBeNull();
    expect(freeDeliveryProgress(5, 20)).toBe(0.25);
    expect(freeDeliveryProgress(50, 20)).toBe(1);
  });
});

describe('orders', () => {
  it('places statuses on the step bar', () => {
    expect(orderStepIndex('New')).toBe(0);
    expect(orderStepIndex('Delivered')).toBe(3);
    expect(orderStepIndex('Cancelled')).toBe(-1);
  });

  it('groups orders for the status tabs', () => {
    const orders = [{ status: 'New' }, { status: 'Ready' }, { status: 'Delivered' }, { status: 'Cancelled' }];
    expect(orderBucket({ status: 'Accepted' })).toBe('active');
    expect(filterOrders(orders, 'all')).toHaveLength(4);
    expect(filterOrders(orders, 'active').map((o) => o.status)).toEqual(['New', 'Ready']);
    expect(filterOrders(orders, 'completed').map((o) => o.status)).toEqual(['Delivered']);
    expect(filterOrders(orders, 'cancelled').map((o) => o.status)).toEqual(['Cancelled']);
  });
});

describe('favourites', () => {
  beforeEach(() => window.localStorage.clear());

  it('toggles a product in and out, newest first', () => {
    const a = product({ id: 'a' });
    const b = product({ id: 'b' });
    let list = toggleFavorite([], a);
    list = toggleFavorite(list, b);
    expect(list.map((f) => f.id)).toEqual(['b', 'a']);
    list = toggleFavorite(list, a);
    expect(list.map((f) => f.id)).toEqual(['b']);
  });

  it('refreshes saved products with the catalogue copy when loaded', () => {
    const saved = toggleFavorite([], product({ id: 'a', price: 1, in_stock: true }));
    const merged = mergeFavorites(saved, [product({ id: 'a', price: 3, in_stock: false })]);
    expect(merged[0].price).toBe(3);
    expect(merged[0].in_stock).toBe(false);
    expect(mergeFavorites(saved, [])[0].price).toBe(1);
  });

  it('round-trips through localStorage per shop and ignores junk', () => {
    writeFavorites('shop1', toggleFavorite([], product()));
    expect(readFavorites('shop1').map((f) => f.id)).toEqual(['p1']);
    expect(readFavorites('shop2')).toEqual([]);
    window.localStorage.setItem(favoritesKey('bad'), '{not json');
    expect(readFavorites('bad')).toEqual([]);
    window.localStorage.setItem(favoritesKey('odd'), JSON.stringify([{ id: 'x' }, 42, null]));
    expect(readFavorites('odd').map((f) => f.id)).toEqual(['x']);
  });

  it('does not throw when storage is unavailable', () => {
    failWrites = true;
    try {
      expect(() => writeFavorites('shop1', [])).not.toThrow();
      expect(() => writeRecentSearches('shop1', ['x'])).not.toThrow();
    } finally {
      failWrites = false;
    }
  });
});

describe('recent searches', () => {
  beforeEach(() => window.localStorage.clear());

  it('puts the newest first, de-duplicates case-insensitively and caps the list', () => {
    let list: string[] = [];
    list = pushRecentSearch(list, 'coffee');
    list = pushRecentSearch(list, 'tea');
    list = pushRecentSearch(list, '  Coffee ');
    expect(list).toEqual(['Coffee', 'tea']);
    for (let i = 0; i < 20; i += 1) list = pushRecentSearch(list, `item ${i}`);
    expect(list).toHaveLength(MAX_RECENT_SEARCHES);
    expect(list[0]).toBe('item 19');
  });

  it('ignores one-letter searches', () => {
    expect(pushRecentSearch(['tea'], 'a')).toEqual(['tea']);
  });

  it('reads back only strings', () => {
    window.localStorage.setItem(recentSearchesKey('s'), JSON.stringify(['ok', 3, null, 'also']));
    expect(readRecentSearches('s')).toEqual(['ok', 'also']);
  });
});

describe('second currency', () => {
  // fx_rate is book-currency units for 1 unit of the second currency (server shop_money.rate_for).
  const shop = { currency: 'USD', second_currency: 'KHR', fx_rate: 1 / 4100 };

  it('converts the book price and rounds riel to whole units', () => {
    expect(secondaryAmount(1.5, shop)).toEqual({ amount: 6150, currency: 'KHR' });
    expect(secondaryAmount(0.25, shop)).toEqual({ amount: 1025, currency: 'KHR' });
  });

  it('prefers an explicit shelf price', () => {
    expect(secondaryAmount(1.5, shop, 6000, 'KHR')).toEqual({ amount: 6000, currency: 'KHR' });
  });

  it('hides a conversion that rounds to nothing (rate entered the wrong way round)', () => {
    const inverted = { currency: 'USD', second_currency: 'KHR', fx_rate: 4100 };
    expect(secondaryAmount(1.5, inverted)).toBeNull();
    expect(secondaryAmount(1.5, inverted, 0, 'KHR')).toBeNull();
  });

  it('is null without a second currency or a rate', () => {
    expect(secondaryAmount(1.5, { currency: 'USD', second_currency: null, fx_rate: null })).toBeNull();
    expect(secondaryAmount(1.5, { currency: 'USD', second_currency: 'KHR', fx_rate: null })).toBeNull();
    expect(secondaryAmount(1.5, { currency: 'USD', second_currency: 'USD', fx_rate: 1 })).toBeNull();
    expect(secondaryAmount(1.5, null)).toBeNull();
  });
});

describe('initials and placeholders', () => {
  it('takes the first letters of the first two words', () => {
    expect(initials('Aiser Test Store')).toBe('AT');
    expect(initials('  coffee   house ')).toBe('CH');
    expect(initials('Tom & Jerry')).toBe('TJ');
  });

  it('takes the first two letters of a single word', () => {
    expect(initials('Aicser')).toBe('AI');
    expect(initials('x')).toBe('X');
  });

  it('falls back to a question mark', () => {
    expect(initials('')).toBe('?');
    expect(initials(null)).toBe('?');
    expect(initials('  - ')).toBe('?');
  });

  it('keeps non-Latin letters whole', () => {
    expect(initials('ហាង កាហ្វេ')).toBe('ហក');
  });

  it('gives one placeholder letter per product name', () => {
    expect(nameInitial('iced coffee')).toBe('I');
    expect(nameInitial('  "Fried" rice')).toBe('F');
    expect(nameInitial('7up')).toBe('7');
    expect(nameInitial('—')).toBe('');
    expect(nameInitial(undefined)).toBe('');
  });
});

describe('bottom padding', () => {
  it('adds up the fixed bars and the safe area', () => {
    expect(contentBottomPadding({})).toBe('calc(16px + env(safe-area-inset-bottom))');
    expect(contentBottomPadding({ nav: true })).toBe('calc(80px + env(safe-area-inset-bottom))');
    expect(contentBottomPadding({ nav: true, cartBar: true })).toBe('calc(136px + env(safe-area-inset-bottom))');
    expect(contentBottomPadding({ nav: true, actionBar: true })).toBe('calc(152px + env(safe-area-inset-bottom))');
    expect(contentBottomPadding({ actionBar: true })).toBe('calc(88px + env(safe-area-inset-bottom))');
  });
});

describe('choosing a size and a colour', () => {
  const v = (label: string, stock: number | null = 5, price_delta = 0) => ({ sku: label, label, price_delta, stock });
  it('reads one list or two from the labels', () => {
    expect(optionGroups([v('S'), v('M'), v('XL')])).toEqual([{ kind: 'size', values: ['S', 'M', 'XL'] }]);
    expect(optionGroups([v('Red'), v('Navy')])[0].kind).toBe('colour');
    expect(optionGroups([v('330'), v('500')])[0].kind).toBe('other');
    expect(optionGroups([v('S / Red'), v('M / Red'), v('M / Black')])).toEqual([{ kind: 'size', values: ['S', 'M'] }, { kind: 'colour', values: ['Red', 'Black'] }]);
    expect(optionGroups([v('M/Red'), v('L/Red')])).toHaveLength(2);
    expect(optionGroups([v('1/2 kg'), v('1/4 kg')])).toEqual([{ kind: 'other', values: ['1/2 kg', '1/4 kg'] }]);
    expect(optionGroups(undefined)).toEqual([]);
  });
  it('knows what is sold out, and never leaves the buyer stuck', () => {
    const all = [v('S / Red', 0), v('S / Black', 0), v('M / Red'), v('L / Black')];
    const g = optionGroups(all);
    expect(optionState(all, g, [null, null], 0, 'S')).toBe('sold_out');
    expect(optionState(all, g, ['M', null], 1, 'Black')).toBe('other');
    expect(pickOption(all, g, ['M', null], 1, 'Red')).toEqual(['M', 'Red']);
    expect(pickOption(all, g, ['M', 'Red'], 1, 'Black')).toEqual([null, 'Black']);
    expect(pickedOption(all, g, ['M', null])).toBeUndefined();
    expect(pickedOption(all, g, ['M', 'Red'])?.label).toBe('M / Red');
  });
  it('shows the lowest price a buyer can really pay', () => {
    expect(fromPrice({ price: 0.5, variants: [v('330', 50, 0.5), v('500', 20, 1)] })).toEqual({ price: 1, varies: true });
    expect(fromPrice({ price: 10, variants: [v('S', 0, -5), v('M')] })).toEqual({ price: 10, varies: false });
    expect(fromPrice({ price: 3 })).toEqual({ price: 3, varies: false });
  });
});
