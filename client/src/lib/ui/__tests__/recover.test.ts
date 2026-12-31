import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOverLimit, isSignedOut, isStaleApp, reloadForNewVersion } from '../recover';

describe('recovering from a broken page', () => {
  afterEach(() => window.sessionStorage.clear());

  it('knows an app updated while the tab was open', () => {
    expect(isStaleApp(new Error('Loading chunk 91992 failed.\n(error: https://app.aicser.com/_next/static/chunks/91992-727f2a53db91451f.js)'))).toBe(true);
    expect(isStaleApp({ name: 'ChunkLoadError', message: 'x' })).toBe(true);
    expect(isStaleApp(new TypeError('Failed to fetch dynamically imported module: /x.js'))).toBe(true);
    expect(isStaleApp(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isSignedOut({ status: 401 })).toBe(true);
    expect(isOverLimit({ status: 429 })).toBe(true);
  });

  it('reloads at most once every 30 seconds, so a page that keeps failing shows its card', () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, reload }, writable: true });
    expect(reloadForNewVersion(1_000_000)).toBe(true);
    expect(reloadForNewVersion(1_010_000)).toBe(false);
    expect(reloadForNewVersion(1_040_001)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
