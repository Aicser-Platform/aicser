/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ee/auth/authClient', () => ({ getEeApiAuthToken: async () => null }));

import { ApiError, GATE_PROMPT_COOLDOWN_MS, fetchApi, handlePlanLimitError, promptForGate, resetGatePrompts } from './api';
import { setInSandbox } from '@/lib/sandboxMode';
import { noteGatePrompt, wasGatePrompted } from '@/lib/ui/gatePrompts';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('gates open their prompt once, for every screen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetGatePrompts();
    setInSandbox(false);
  });

  it('a plan limit the person runs into opens plans once; the screen helpers then do nothing more', async () => {
    const opened: unknown[] = [];
    const on = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener('open-pricing-modal', on);
    const answers = [
      reply(403, { detail: { error: 'project_limit_reached', message: 'Your plan allows 1 project.' } }),
      reply(402, { error: 'upgrade_required', message: 'Embedding needs the Team plan.' }),
    ];
    vi.stubGlobal('fetch', vi.fn(async () => answers.shift()));
    const limit = await fetchApi('projects', { method: 'POST', body: '{}' }).catch((e) => e);
    const embed = await fetchApi('embed', { method: 'POST', body: '{}' }).catch((e) => e);
    window.removeEventListener('open-pricing-modal', on);
    expect(opened).toHaveLength(1); // the second waits out the cooldown
    expect(handlePlanLimitError(limit)).toBe(true); // handled, without a second prompt
    expect((embed as ApiError & { prompted?: boolean }).prompted).toBe(true);
  });

  it('a page loading in the background opens nothing; after the cooldown a click prompts again', () => {
    const opened: unknown[] = [];
    const on = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener('open-pricing-modal', on);
    promptForGate(new ApiError(402, { message: 'Needs Team' }), 'lakehouse/tables', 'GET', 1_000);
    promptForGate(new ApiError(402, { message: 'Needs Team' }), 'lakehouse/tables', 'POST', 2_000);
    promptForGate(new ApiError(402, { message: 'Needs Team' }), 'lakehouse/tables', 'POST', 3_000);
    promptForGate(new ApiError(402, { message: 'Needs Team' }), 'lakehouse/tables', 'POST', 2_000 + GATE_PROMPT_COOLDOWN_MS);
    window.removeEventListener('open-pricing-modal', on);
    expect(opened).toHaveLength(2);
  });

  it('in a try-it workspace a plan gate offers to keep the work, never plans', () => {
    setInSandbox(true);
    const plans: unknown[] = [];
    const keep: unknown[] = [];
    const onPlans = (e: Event) => plans.push((e as CustomEvent).detail);
    const onKeep = (e: Event) => keep.push((e as CustomEvent).detail);
    window.addEventListener('open-pricing-modal', onPlans);
    window.addEventListener('aicser:sandbox-save', onKeep);
    promptForGate(new ApiError(402, { message: 'Needs Team' }), 'catalog/assets', 'POST', 1_000);
    window.removeEventListener('open-pricing-modal', onPlans);
    window.removeEventListener('aicser:sandbox-save', onKeep);
    expect(plans).toHaveLength(0);
    expect(keep).toEqual([{ reason: 'blocked' }]);
  });

  it('a toast that only repeats a gate that already prompted is dropped, others are not', () => {
    noteGatePrompt("This isn't available in the sandbox. Start a Team trial to use it.");
    expect(wasGatePrompted("Failed to create project: This isn't available in the sandbox. Start a Team trial to use it.")).toBe(true);
    expect(wasGatePrompted('Failed to create project: name taken')).toBe(false);
    expect(wasGatePrompted("This isn't available in the sandbox. Start a Team trial to use it.", Date.now() + 10_000)).toBe(false);
  });
});
