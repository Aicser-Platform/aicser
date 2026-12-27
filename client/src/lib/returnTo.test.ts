import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdReturnPath, loginHref, safeReturnPath, takeReturnPath } from './returnTo';

describe('safeReturnPath', () => {
  it.each(['/apps?app=af62&entity=deals', '/dashboards?id=1#page-2', '/drive', '/s/abc123', '/invite/accept?token=x'])(
    'keeps a page of the app: %s',
    (p) => expect(safeReturnPath(p)).toBe(p),
  );

  it.each([
    null, '', 'apps', '//evil.example/x', '/\\evil.example', 'https://evil.example/', '/x\n//evil.example',
    '/ apps', '/login?next=/apps', '/logout', '/api/auth/me', '/oauth/authorize', `/${'a'.repeat(600)}`,
  ])('drops another site or a sign-in page: %s', (p) => expect(safeReturnPath(p)).toBeNull());
});

describe('loginHref', () => {
  it('comes back to the page given, with a reason', () => {
    expect(loginHref('/apps?app=x', 'session_expired')).toBe('/login?next=%2Fapps%3Fapp%3Dx&reason=session_expired');
  });

  it('leaves out a page it would not open', () => {
    expect(loginHref('//evil.example')).toBe('/login');
  });
});

describe('the held page', () => {
  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('comes back once', () => {
    holdReturnPath('/apps?app=x');
    expect(takeReturnPath()).toBe('/apps?app=x');
    expect(takeReturnPath()).toBeNull();
  });

  it('is forgotten after an hour', () => {
    vi.useFakeTimers();
    holdReturnPath('/apps?app=x');
    vi.advanceTimersByTime(61 * 60 * 1000);
    expect(takeReturnPath()).toBeNull();
  });

  it('never holds another site', () => {
    holdReturnPath('//evil.example');
    expect(takeReturnPath()).toBeNull();
  });
});
