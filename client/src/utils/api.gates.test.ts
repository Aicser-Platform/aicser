/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ee/auth/authClient', () => ({ getEeApiAuthToken: async () => null }));

import { ApiError, fetchApi, handlePlanLimitError } from './api';
import { noteGatePrompt, wasGatePrompted } from '@/lib/ui/gatePrompts';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('gates open their prompt once, for every screen', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a plan limit or a plan feature opens plans; the screen helpers then do nothing more', async () => {
    const opened: unknown[] = [];
    const on = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener('open-pricing-modal', on);
    const answers = [
      reply(403, { detail: { error: 'project_limit_reached', message: 'Your plan allows 1 project.' } }),
      reply(402, { error: 'upgrade_required', message: 'Embedding needs the Team plan.' }),
    ];
    vi.stubGlobal('fetch', vi.fn(async () => answers.shift()));
    const limit = await fetchApi('projects', { method: 'POST', body: '{}' }).catch((e) => e);
    await fetchApi('embed', { method: 'POST', body: '{}' }).catch(() => undefined);
    window.removeEventListener('open-pricing-modal', on);
    expect(opened).toHaveLength(2);
    expect(limit).toBeInstanceOf(ApiError);
    expect(handlePlanLimitError(limit)).toBe(true); // handled, without a second prompt
  });

  it('a toast that only repeats a gate that already prompted is dropped, others are not', () => {
    noteGatePrompt("This isn't available in the sandbox. Start a Team trial to use it.");
    expect(wasGatePrompted("Failed to create project: This isn't available in the sandbox. Start a Team trial to use it.")).toBe(true);
    expect(wasGatePrompted('Failed to create project: name taken')).toBe(false);
    expect(wasGatePrompted("This isn't available in the sandbox. Start a Team trial to use it.", Date.now() + 10_000)).toBe(false);
  });
});
