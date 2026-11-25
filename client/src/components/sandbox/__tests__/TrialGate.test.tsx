/** @vitest-environment jsdom */
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.NEXT_PUBLIC_EDITION = 'enterprise'; });
vi.mock('next/dynamic', () => ({ default: () => ({ picture }: { picture?: HTMLElement | null }) => <div data-testid="ended">{picture ? 'picture' : 'shape'}</div> }));
vi.mock('@/components/ui/AppLoadingIndicator', () => ({ PageLoading: () => <div data-testid="loading" /> }));

import { TrialGate, signedOutReason } from '../TrialGate';
import { clearTrialEnded, isTrialEnded, rememberTrial, hadTrial } from '@/lib/trialEnded';
import { fetchApi } from '@/utils/api';

const soon = () => new Date(Date.now() + 3_600_000).toISOString();
const past = () => new Date(Date.now() - 3_600_000).toISOString();
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const http = vi.fn();
const asked = () => http.mock.calls.map(([url]) => String(url));

function App() {
  React.useEffect(() => { void fetchApi('/charts').catch(() => undefined); }, []);
  return <p>the app</p>;
}
const show = () => render(
  <QueryClientProvider client={new QueryClient()}><TrialGate><App /></TrialGate></QueryClientProvider>,
);

describe('TrialGate', () => {
  beforeEach(() => {
    http.mockReset();
    localStorage.clear();
    vi.stubGlobal('fetch', http);
  });
  afterEach(() => {
    act(() => clearTrialEnded());
    vi.unstubAllGlobals();
  });

  it('opened after the time is up, asks one question and loads nothing of the app', async () => {
    rememberTrial(past());
    http.mockImplementation(() => reply(200, { active: false, expires_at: past(), credits: { used: 0, limit: 30 } }));
    show();
    await waitFor(() => expect(screen.getByTestId('ended')).toBeInTheDocument());
    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toContain('sandbox/status');
    expect(onlineManager.isOnline()).toBe(false);
  });

  it('a kept workspace (or another account) opens as usual and is not asked about again', async () => {
    rememberTrial(past());
    http.mockImplementation((url: string) => (String(url).includes('sandbox') ? reply(404, { detail: 'no' }) : reply(200, {})));
    show();
    await waitFor(() => expect(screen.getByText('the app')).toBeInTheDocument());
    expect(hadTrial()).toBe(false);
  });

  it('a refusal in the middle of work closes the app behind its own picture, and later calls stay in the browser', async () => {
    http.mockImplementation((url: string) => (String(url).includes('sandbox')
      ? reply(200, { active: true, expires_at: soon(), credits: { used: 0, limit: 30 } })
      : reply(403, { detail: 'ended', code: 'sandbox_ended' })));
    show();
    await waitFor(() => expect(screen.getByTestId('ended')).toHaveTextContent('picture'));
    const before = http.mock.calls.length;
    await expect(fetchApi('/charts')).rejects.toMatchObject({ status: 403 });
    expect(http.mock.calls.length).toBe(before);
    await fetchApi('/api/sandbox/status');
    expect(http.mock.calls.length).toBe(before + 1);
  });

  it('the clock ends it without waiting for a refusal', async () => {
    http.mockImplementation((url: string) => (String(url).includes('sandbox')
      ? reply(200, { active: true, expires_at: new Date(Date.now() + 150).toISOString(), credits: { used: 0, limit: 30 } })
      : reply(200, {})));
    show();
    expect(screen.getByText('the app')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('ended')).toBeInTheDocument(), { timeout: 2000 });
    expect(isTrialEnded()).toBe(true);
  });

  it('signed out after the end, the sign-in page says so once', () => {
    rememberTrial(past());
    expect(signedOutReason()).toBe('trial_over');
    expect(signedOutReason()).toBe('');
  });
});
