'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/utils/api';
import { setInSandbox } from '@/lib/sandboxMode';

export interface SandboxStatus {
  /** false: this account has no try-it workspace (the hook then returns undefined). */
  sandbox?: boolean;
  active: boolean;
  tier: 'guest' | 'verified';
  expires_at: string;
  /** When an ended workspace is erased. */
  purge_at?: string;
  /** Once ended: what the visitors made in it. */
  built?: { conversations: number; charts: number; dashboards: number };
  is_owner: boolean;
  can_keep: boolean;
  credits: { used: number; limit: number };
  business?: string;
  questions?: string[];
  domains?: { key: string; label: string; group?: string }[];
  questions_by_domain?: Record<string, string[]>;
}

export const SANDBOX_STATUS_KEY = ['sandbox-status'];

const isEnterprise = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());

/** The try-it workspace this person is in, or undefined (not in one, community edition, or loading). */
export function useSandboxStatus(): SandboxStatus | undefined {
  const { data } = useQuery({
    queryKey: SANDBOX_STATUS_KEY,
    queryFn: async () => {
      const status = await fetchApi<SandboxStatus>('/api/sandbox/status');
      setInSandbox(status.sandbox !== false && status.active);
      return status;
    },
    enabled: isEnterprise,
    retry: false,
    networkMode: 'always', // still asked once the trial is over, when everything else has stopped
    // Most people have no try-it workspace: asked once a session, not on every page.
    staleTime: (query) => (query.state.data?.sandbox === false ? Infinity : 60_000),
    refetchInterval: (query) => (query.state.data?.active ? 120_000 : false),
  });
  return data?.sandbox === false ? undefined : data;
}

/** Why a visitor is asked to keep their work; each opens the same dialog with its own words. */
export type SaveWorkReason = 'save' | 'share' | 'connect' | 'invite' | 'limit' | 'ended' | 'blocked' | 'keep';

export const SAVE_WORK_EVENT = 'aicser:sandbox-save';

/** Ask a sandbox visitor to keep their workspace (sign up) at the moment it matters. */
export function askToKeepWork(reason: SaveWorkReason): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SAVE_WORK_EVENT, { detail: { reason } }));
}

/** A funnel step the page saw. Once per workspace on the server; failures don't matter. */
export function recordSandboxStep(event: 'first_answer' | 'saved_work' | 'signup_prompt'): void {
  void fetchApi('/api/sandbox/event', { method: 'POST', body: JSON.stringify({ event }) }).catch(() => undefined);
}
