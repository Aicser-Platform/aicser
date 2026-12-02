/**
 * A trial workspace waiting to be kept with another sign-in (Google, Telegram, an account the person
 * already has). The ticket lives in this tab's sessionStorage: it survives signing out of the guest
 * (which clears localStorage) and the Google round trip, and dies with the tab. The server also holds it
 * for the browser in an httpOnly cookie, for a sign-up confirmed from an email link in another tab
 * (the proxy sends that sign-in to /keep-workspace). Server: sandbox claim.
 */
import { clearIntentionalLogout } from '@/auth/logoutBarrier';
import { clearCeBearerToken } from '@/auth/ce/bearerToken';
import { resetWorkspaceScope } from '@/utils/resetWorkspaceScope';

const KEY = 'aicser.sandbox.claim';

export const KEEP_WORKSPACE_PATH = '/keep-workspace';

interface Held {
  ticket: string;
  until: number;
}

export function holdClaimTicket(ticket: string, seconds: number): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ticket, until: Date.now() + seconds * 1000 } satisfies Held));
  } catch {
    // without storage the visitor can still keep the workspace with email and password
  }
}

export function heldClaimTicket(): string | null {
  try {
    const held = JSON.parse(sessionStorage.getItem(KEY) || 'null') as Held | null;
    if (held && typeof held.ticket === 'string' && held.until > Date.now()) return held.ticket;
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing held
  }
  return null;
}

export function dropClaimTicket(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing to drop
  }
}

/** A fresh sign-in cookie was set: drop what the last session left in this tab (sign-out flag, old
 * bearer, its workspace), as login does, then open the app. */
export function openSignedInApp(path = '/chat'): void {
  clearIntentionalLogout();
  clearCeBearerToken();
  resetWorkspaceScope();
  window.location.assign(path);
}

/** Back into the trial workspace the ticket came from (they changed their mind on the sign-in page). */
export async function resumeTrialWorkspace(ticket: string | null): Promise<void> {
  const response = await fetch('/api/sandbox/resume', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ticket ? { ticket } : {}), // none: the browser's claim cookie carries it
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data?.detail?.message || (typeof data?.detail === 'string' ? data.detail : '') || 'resume_failed');
  }
  openSignedInApp();
}
