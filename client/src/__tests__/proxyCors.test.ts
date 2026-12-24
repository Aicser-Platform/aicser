import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { allowedCorsOrigin, proxy } from '../proxy';

describe('API CORS allowlist', () => {
  afterEach(() => {
    delete process.env.CORS_ALLOWED_ORIGINS;
    delete process.env.NEXT_PUBLIC_APP_URL;
  });

  it('answers this app and its configured origins', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.aicser.com';
    process.env.CORS_ALLOWED_ORIGINS = 'https://admin.example.com, https://ops.example.com/';
    expect(allowedCorsOrigin('http://localhost:3001', 'http://localhost:3001')).toBe('http://localhost:3001');
    expect(allowedCorsOrigin('https://app.aicser.com', 'http://internal:3000')).toBe('https://app.aicser.com');
    expect(allowedCorsOrigin('https://ops.example.com', 'http://internal:3000')).toBe('https://ops.example.com');
  });

  it('gives any other site nothing (it used to echo every origin with credentials)', () => {
    expect(allowedCorsOrigin('https://evil.example', 'https://app.aicser.com')).toBeNull();
    expect(allowedCorsOrigin('https://sub.app.aicser.com', 'https://app.aicser.com')).toBeNull();
    expect(allowedCorsOrigin(null, 'https://app.aicser.com')).toBeNull();
  });
});

describe('WebDAV and trailing slashes', () => {
  const run = (url: string, method = 'GET', headers: Record<string, string> = {}) =>
    proxy(new NextRequest(url, { method, headers }));

  it('lets WebDAV requests through untouched, OPTIONS included', () => {
    for (const [url, method] of [['http://a.test/api/dav/', 'OPTIONS'], ['http://a.test/api/dav/Exports/', 'PROPFIND']]) {
      const res = run(url, method, { origin: 'http://evil.test' });
      expect(res.headers.get('x-middleware-next')).toBe('1');
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('drops a trailing slash from pages but not from the API', () => {
    const page = run('http://a.test/dashboards/?x=1');
    expect(page.status).toBe(308);
    expect(page.headers.get('location')).toBe('http://a.test/dashboards?x=1');
    expect(run('http://a.test/api/dav/Inbox/').status).not.toBe(308);
  });
});

describe('Share link pages', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("only lets the link's allowed sites frame /s/{slug}", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ allowed_domains: ['portal.acme.com'] })));
    vi.stubGlobal('fetch', fetchMock);
    const res = await proxy(new NextRequest('http://a.test/s/abc1234567'));
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/api/share-links/frame/abc1234567');
    expect(res.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'self' https://portal.acme.com https://*.portal.acme.com",
    );
  });

  it('keeps the default when the link names no sites, or the server does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ allowed_domains: [] }))));
    expect((await proxy(new NextRequest('http://a.test/s/abc1234567'))).headers.get('content-security-policy')).not.toContain(
      'frame-ancestors',
    );
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect((await proxy(new NextRequest('http://a.test/s/abc1234567'))).headers.get('content-security-policy')).not.toContain(
      'frame-ancestors',
    );
  });
});
