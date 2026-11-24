import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

function jwt(claims: Record<string, unknown>): string {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${b64({ alg: 'HS256' })}.${b64(claims)}.sig`;
}

async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv('AISER_SANDBOX_ENABLED', on ? 'true' : '');
  vi.stubEnv('NEXT_PUBLIC_AISER_DEPLOYMENT_MODE', 'saas');
  return (await import('../proxy')).proxy;
}

const visit = (proxy: (r: NextRequest) => Response, url: string, cookie = '') =>
  proxy(new NextRequest(url, { headers: cookie ? { cookie } : {} }));
const location = (response: Response) => response.headers.get('location') || '';

describe('signed-out visits to the front door open a trial (hosted, trials on)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('sends /chat and a bare / to a trial; deep links, callbacks and returning people still sign in', async () => {
    const proxy = await load(true);
    expect(location(visit(proxy, 'https://app.example/chat'))).toBe('https://app.example/try?auto=1');
    expect(location(visit(proxy, 'https://app.example/'))).toBe('https://app.example/try?auto=1');
    expect(location(visit(proxy, 'https://app.example/?code=abc'))).toContain('/login');
    expect(location(visit(proxy, 'https://app.example/dashboards/42'))).toContain('/login?next=%2Fdashboards%2F42');
    expect(location(visit(proxy, 'https://app.example/chat', 'aicser_returning=1'))).toContain('/login?next=%2Fchat');
  });

  it('remembers a browser that signed in to a real account (Telegram accounts have no email), never for a guest', async () => {
    const proxy = await load(true);
    const member = visit(proxy, 'https://app.example/chat', `auth_token=${jwt({ sub: 'u1', email: 'ana@example.org' })}`);
    expect(member.headers.get('set-cookie')).toMatch(/aicser_returning=1.*HttpOnly/i);
    const telegram = visit(proxy, 'https://app.example/chat', `auth_token=${jwt({ sub: 'u2', email: '' })}`);
    expect(telegram.headers.get('set-cookie')).toMatch(/aicser_returning=1/);
    const guest = visit(proxy, 'https://app.example/chat', `auth_token=${jwt({ sub: 'g', email: 'guest-1@sandbox.invalid' })}`);
    expect(guest.headers.get('set-cookie') || '').not.toMatch(/aicser_returning/);
  });

  it('a real sign-in with a trial waiting keeps it once, from any tab; a guest is never sent there', async () => {
    const proxy = await load(true);
    const member = `auth_token=${jwt({ sub: 'u1', email: 'ana@example.org' })}`;
    const kept = visit(proxy, 'https://app.example/chat', `${member}; aicser_keep=1`);
    expect(location(kept)).toBe('https://app.example/keep-workspace');
    expect(kept.headers.get('set-cookie')).toMatch(/aicser_keep=;.*Max-Age=0/i);
    expect(location(visit(proxy, 'https://app.example/dashboards', `${member}; aicser_keep=1`))).toBe('');
    const guest = `auth_token=${jwt({ sub: 'g', email: 'guest-1@sandbox.invalid' })}; aicser_keep=1`;
    expect(location(visit(proxy, 'https://app.example/chat', guest))).toBe('');
  });

  it('changes nothing when trials are off', async () => {
    const proxy = await load(false);
    expect(location(visit(proxy, 'https://app.example/chat'))).toContain('/login?next=%2Fchat');
  });
});
