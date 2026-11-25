import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { contentSecurityPolicy } from '@/lib/security/contentSecurityPolicy';

const get = (path: string, cookie?: string) =>
  proxy(new NextRequest(`https://app.example${path}`, { headers: cookie ? { cookie } : {} }));
const csp = (path: string, cookie?: string) => get(path, cookie).headers.get('content-security-policy') ?? '';

describe('script policy', () => {
  it('lets only this response\'s scripts run, with a new nonce each time', () => {
    const a = csp('/login');
    const b = csp('/login');
    expect(a).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{24}' 'strict-dynamic' 'wasm-unsafe-eval';/);
    expect(a).not.toContain('unsafe-inline');
    expect(a).not.toContain("'unsafe-eval'");
    expect(a.match(/nonce-[^']+/)?.[0]).not.toBe(b.match(/nonce-[^']+/)?.[0]);
    expect(csp('/dashboards', 'auth_token=a.b.c')).toContain("object-src 'none'");
  });

  it('keeps who may frame a page, and leaves files and the API alone', () => {
    const claims = Buffer.from(JSON.stringify({ allowed_domains: ['shop.example'] })).toString('base64url');
    expect(csp(`/embed/chart/x?token=h.${claims}.s`)).toMatch(/script-src .*frame-ancestors 'self' https:\/\/shop\.example/);
    expect(csp('/tg')).toContain('https://web.telegram.org');
    expect(csp('/logos/apps/notion.svg')).toBe('');
    expect(get('/api/users/me').headers.get('content-security-policy')).toBeNull();
  });

  it('lets only Office pages evaluate strings (its library does)', () => {
    expect(csp('/office/excel')).toContain("'unsafe-eval'");
    expect(contentSecurityPolicy({ nonce: 'x' })).not.toContain("'unsafe-eval'");
  });
});
