/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ee/auth/authClient', () => ({ getEeApiAuthToken: async () => null }));

import { fetchApi } from './api';

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

describe('read-mostly answers are reused briefly', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks once for settings opened from several places, and again after a change', async () => {
    let n = 0;
    const fetchMock = vi.fn(async () => reply({ theme: 'dark', n: ++n }));
    vi.stubGlobal('fetch', fetchMock);
    const a = await fetchApi('users/settings');
    const b = await fetchApi('users/settings');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(b).toEqual(a);
    b.theme = 'light';
    expect((await fetchApi('users/settings')).theme).toBe('dark'); // callers get their own copies
    await fetchApi('users/settings', { method: 'PUT', body: '{}' });
    await fetchApi('users/settings');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('other reads are not kept', async () => {
    const fetchMock = vi.fn(async () => reply({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchApi('apps');
    await fetchApi('apps');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
