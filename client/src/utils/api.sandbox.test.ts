/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ee/auth/authClient', () => ({ getEeApiAuthToken: async () => null }));

import { fetchApi } from './api';

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('fetchApi and try-it workspaces', () => {
  const asks: string[] = [];
  let saves = 0;
  const onAsk = (e: Event) => asks.push((e as CustomEvent).detail.reason);
  const onSaved = () => { saves += 1; };

  beforeEach(() => {
    asks.length = 0;
    saves = 0;
    window.addEventListener('aicser:sandbox-save', onAsk);
    window.addEventListener('aicser:saved', onSaved);
  });
  afterEach(() => {
    window.removeEventListener('aicser:sandbox-save', onAsk);
    window.removeEventListener('aicser:saved', onSaved);
    vi.unstubAllGlobals();
  });

  it('a sandbox refusal asks to keep the work, with the reason that fits where it happened', async () => {
    const answers = [
      reply(403, { detail: 'This isnt available in the sandbox.', code: 'sandbox_blocked' }),
      reply(403, { detail: { code: 'sandbox_blocked', message: 'Start a Team trial to connect your own systems.' } }),
      reply(403, { detail: 'This sandbox has ended.', code: 'sandbox_ended' }),
      reply(403, { detail: 'Not allowed' }),
    ];
    vi.stubGlobal('fetch', vi.fn(async () => answers.shift()));
    await expect(fetchApi('api/share-links', { method: 'POST', body: '{}' })).rejects.toThrow();
    await expect(fetchApi('data/sources', { method: 'POST', body: '{}' })).rejects.toThrow('connect your own systems');
    await expect(fetchApi('charts', { method: 'POST', body: '{}' })).rejects.toThrow();
    await expect(fetchApi('charts', { method: 'POST', body: '{}' })).rejects.toThrow('Not allowed');
    expect(asks).toEqual(['share', 'connect', 'ended']); // an ordinary 403 asks nothing
  });

  it('creating a chart or dashboard is a save; reading or changing one is not', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { id: 'x' })));
    await fetchApi('charts', { method: 'POST', body: '{}' });
    await fetchApi('/api/dashboards/', { method: 'POST', body: '{}' });
    await fetchApi('charts');
    await fetchApi('charts/x/rename', { method: 'POST', body: '{}' });
    expect(saves).toBe(2);
  });
});
