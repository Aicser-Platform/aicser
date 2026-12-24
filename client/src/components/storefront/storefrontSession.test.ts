import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deliveryFeeKind,
  forgetShopTokens,
  getInitData,
  getStartParam,
  INIT_DATA_KEY,
  isAuthError,
  legacySessionKey,
  mergeOrders,
  orderFeeStatus,
  readShopTokens,
  rememberShopToken,
  shopFetch,
  ShopApiError,
  storeCodeFromStartParam,
} from './storefrontLib';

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
const realSession = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
beforeAll(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true });
  Object.defineProperty(window, 'sessionStorage', { value: memoryStorage(), configurable: true });
});
afterAll(() => {
  if (realLocal) Object.defineProperty(window, 'localStorage', realLocal);
  if (realSession) Object.defineProperty(window, 'sessionStorage', realSession);
});
beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/tg/s/k5yoyu99');
  delete (window as unknown as { Telegram?: unknown }).Telegram;
});

const INIT = 'query_id=AAE&user=%7B%22id%22%3A42%7D&auth_date=1700000000&start_param=k5yoyu99&hash=abc';

describe('Telegram initData', () => {
  it('reads #tgWebAppData and keeps it for the next page of this visit', () => {
    window.history.replaceState(null, '', `/tg/m#tgWebAppData=${encodeURIComponent(INIT)}&tgWebAppVersion=8.0`);
    expect(getInitData()).toBe(INIT);
    expect(window.sessionStorage.getItem(INIT_DATA_KEY)).toBe(INIT);
    // Marketplace → store: a new page without the hash still finds it.
    window.history.replaceState(null, '', '/tg/s/k5yoyu99');
    expect(getInitData()).toBe(INIT);
  });

  it("falls back to the SDK and to the SDK's own sessionStorage copy", () => {
    expect(getInitData()).toBeNull();
    window.sessionStorage.setItem('__telegram__initParams', JSON.stringify({ tgWebAppData: INIT }));
    expect(getInitData()).toBe(INIT);
    window.sessionStorage.clear();
    (window as unknown as { Telegram: unknown }).Telegram = { WebApp: { initData: 'from-sdk=1&hash=x' } };
    expect(getInitData()).toBe('from-sdk=1&hash=x');
  });

  it('finds the start parameter in the SDK, the launch URL or initData', () => {
    window.history.replaceState(null, '', '/tg/m#tgWebAppStartParam=s_abcd1234');
    expect(getStartParam()).toBe('s_abcd1234');
    window.history.replaceState(null, '', `/tg/m#tgWebAppData=${encodeURIComponent(INIT)}`);
    expect(getStartParam()).toBe('k5yoyu99');
    (window as unknown as { Telegram: unknown }).Telegram = { WebApp: { initDataUnsafe: { start_param: 'zz99yy88' } } };
    expect(getStartParam()).toBe('zz99yy88');
  });

  it('turns a start parameter into a store code', () => {
    expect(storeCodeFromStartParam('k5yoyu99')).toBe('k5yoyu99');
    expect(storeCodeFromStartParam('s_k5yoyu99')).toBe('k5yoyu99');
    expect(storeCodeFromStartParam('market')).toBeNull();
    expect(storeCodeFromStartParam('')).toBeNull();
    expect(storeCodeFromStartParam('bad code!')).toBeNull();
  });
});

describe('shopFetch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the token as a header and as ?token= (the app host proxy drops X-Shop-Session)', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ orders: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await shopFetch('k5yoyu99/orders', undefined, 'body.sig');
    await shopFetch('k5yoyu99/products?limit=24', undefined, 'body.sig');
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls[0][0]).toBe('/api/apps/public-shop/k5yoyu99/orders?token=body.sig');
    expect((calls[0][1].headers as Record<string, string>)['X-Shop-Session']).toBe('body.sig');
    expect(calls[1][0]).toBe('/api/apps/public-shop/k5yoyu99/products?limit=24&token=body.sig');
  });

  it('throws ShopApiError with the status and the server message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'error', message: 'Storefront session expired.' }), { status: 401 })));
    const err = await shopFetch('k5yoyu99/orders', undefined, 'x.y').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ShopApiError);
    expect((err as ShopApiError).status).toBe(401);
    expect((err as Error).message).toBe('Storefront session expired.');
    expect(isAuthError(err)).toBe(true);
    expect(isAuthError(new Error('x'))).toBe(false);
  });
});

describe('buyer tokens on this device', () => {
  it('keeps the newest first, migrates the old single token and forgets refused ones', () => {
    window.localStorage.setItem(legacySessionKey('k5'), 'old.tok');
    expect(readShopTokens('k5')).toEqual(['old.tok']);
    expect(rememberShopToken('k5', 'guest.tok')).toEqual(['guest.tok', 'old.tok']);
    expect(window.localStorage.getItem(legacySessionKey('k5'))).toBeNull();
    expect(rememberShopToken('k5', 'tg.tok')).toEqual(['tg.tok', 'guest.tok', 'old.tok']);
    expect(rememberShopToken('k5', 'guest.tok')).toEqual(['guest.tok', 'tg.tok', 'old.tok']);
    expect(forgetShopTokens('k5', ['old.tok'])).toEqual(['guest.tok', 'tg.tok']);
    expect(readShopTokens('other')).toEqual([]);
  });

  it('merges orders from several tokens once each, newest first', () => {
    const a = { id: '1', number: 'A-1', ordered_on: '2026-12-20' };
    const b = { id: '2', number: 'A-2', ordered_on: '2026-12-22' };
    const c = { id: '3', number: 'A-10', ordered_on: '2026-12-22' };
    expect(mergeOrders([[a, b], [b, c]]).map((o) => o.id)).toEqual(['3', '2', '1']);
  });
});

describe('delivery fee honesty', () => {
  it('never reads a default 0 fee as free delivery', () => {
    expect(deliveryFeeKind({ delivers: true, delivery_fee: 0 })).toBe('to_confirm');
    expect(deliveryFeeKind({ delivers: true, delivery_fee: 0, delivery_fee_status: 'to_confirm' })).toBe('to_confirm');
    expect(deliveryFeeKind({ delivers: true, delivery_fee: 1.5, delivery_fee_status: 'charged' })).toBe('fee');
    expect(deliveryFeeKind({ delivers: true, delivery_fee: 2 })).toBe('fee');
    expect(deliveryFeeKind({ delivers: false, delivery_fee: 0 })).toBe('pickup_only');
  });

  it("uses the server's status for an order, else its amount", () => {
    expect(orderFeeStatus({ fulfilment: 'Delivery', shipping_fee: 0, shipping_fee_status: 'free' })).toBe('free');
    expect(orderFeeStatus({ fulfilment: 'Delivery', shipping_fee: 0 })).toBe('to_confirm');
    expect(orderFeeStatus({ fulfilment: 'Delivery', shipping_fee: 2 })).toBe('charged');
    expect(orderFeeStatus({ fulfilment: 'Pickup', shipping_fee: 0 })).toBe('none');
  });
});
