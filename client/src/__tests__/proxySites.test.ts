import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { isSiteHost, siteRoute } from '../proxy';

describe("an organization's own address", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('is any host but the app\'s own, and only where the app names its hosts', () => {
    const app = ['app.aicser.com'];
    expect(isSiteHost('shop.example.com', app)).toBe(true);
    expect(isSiteHost('dara.aicser.site', app)).toBe(true);
    expect(isSiteHost('app.aicser.com', app)).toBe(false);
    for (const local of ['localhost', '127.0.0.1', 'web.localhost', '10.0.0.5', '']) expect(isSiteHost(local, app)).toBe(false);
    expect(isSiteHost('shop.example.com', [])).toBe(false); // not configured: never
  });

  it('shows its page at "/" and the page\'s own paths, and nothing of the app', () => {
    expect(siteRoute('/', '/store/ABC123')).toEqual({ rewrite: '/store/ABC123' });
    expect(siteRoute('/store/ABC123/orders', '/store/ABC123')).toEqual({ rewrite: null });
    expect(siteRoute('/pay/tok', '/store/ABC123')).toEqual({ rewrite: null });
    for (const app of ['/chat', '/login', '/settings', '/store/OTHER', '/store/ABC1234']) {
      expect(siteRoute(app, '/store/ABC123')).toBeNull();
    }
  });

  it('asks the server once a minute what the address serves, and answers 404 for the rest', async () => {
    vi.stubEnv('AISER_APP_HOSTS', 'app.aicser.com');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ kind: 'shop', path: '/store/ABC123' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { proxy } = await import('../proxy');
    const at = (path: string) => proxy(new NextRequest(`https://shop.example.com${path}`, { headers: { host: 'shop.example.com' } }));

    const home = await at('/');
    expect(home.headers.get('x-middleware-rewrite')).toContain('/store/ABC123');
    expect((await at('/chat')).status).toBe(404);
    expect((await at('/api/users/me')).status).toBe(404);
    expect((await at('/api/apps/public-shop/ABC123')).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0] ?? '')).toContain('/api/sites/resolve?host=shop.example.com');
  });

  it('an address the server doesn\'t know is 404, and a server that is busy is not remembered', async () => {
    vi.stubEnv('AISER_APP_HOSTS', 'app.aicser.com');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ path: '/p/menu' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { proxy } = await import('../proxy');
    const at = () => proxy(new NextRequest('https://menu.example.com/', { headers: { host: 'menu.example.com' } }));
    expect((await at()).status).toBe(404);
    expect((await at()).headers.get('x-middleware-rewrite')).toContain('/p/menu');
  });
});
