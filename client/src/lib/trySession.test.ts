import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInAccount } from './trySession';

const answer = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))));

describe('signedInAccount (/try)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is true only for a signed-in account that has no trial', async () => {
    answer(200, { sandbox: false, active: false });
    expect(await signedInAccount()).toBe(true);
    answer(200, { sandbox: true, active: true });
    expect(await signedInAccount()).toBe(false);
  });

  it('is false when signed out or the server cannot be reached', async () => {
    answer(401, { detail: 'Not authenticated' });
    expect(await signedInAccount()).toBe(false);
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    expect(await signedInAccount()).toBe(false);
  });
});
