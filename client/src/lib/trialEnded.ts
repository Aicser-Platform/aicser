/**
 * Whether the sandbox trial in this browser is over. Once it is, the app closes behind one page
 * (components/sandbox/TrialGate) and nothing else is asked of the server: it would refuse it anyway.
 * The end is remembered in this browser, so opening the app later asks one question, not fifty.
 */
import { onlineManager } from '@tanstack/react-query';

const KEY = 'aicser.trial.until';

let ended = false;
const listeners = new Set<() => void>();

export const isTrialEnded = (): boolean => ended;

export function onTrialEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The server said the trial is over. Holds until the page is loaded again. */
export function markTrialEnded(): void {
  if (ended) return;
  ended = true;
  onlineManager.setOnline(false); // whatever is still mounted stops refetching
  listeners.forEach((listener) => listener());
}

/** Someone else is signing in here (or the person signed out): the app opens again for whoever comes next. */
export function clearTrialEnded(): void {
  if (!ended) return;
  ended = false;
  onlineManager.setOnline(true);
  listeners.forEach((listener) => listener());
}

export function rememberTrial(expiresAt: string): void {
  try {
    localStorage.setItem(KEY, expiresAt);
  } catch {
    // private window: the status request finds out instead
  }
}

export function forgetTrial(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing kept
  }
}

/** A trial was open in this browser (over or not). */
export function hadTrial(): boolean {
  try {
    return Boolean(localStorage.getItem(KEY));
  } catch {
    return false;
  }
}

/** A trial was open in this browser and its time is up: ask before loading anything. */
export function trialMayHaveEnded(now = Date.now()): boolean {
  try {
    const until = Date.parse(localStorage.getItem(KEY) || '');
    return Number.isFinite(until) && until <= now;
  } catch {
    return false;
  }
}

/** Still answered after the end: keeping the workspace, and signing in or out. */
export const allowedAfterTrial = (endpoint: string): boolean => /^\/?(?:api\/)?(?:sandbox|auth)(?:\/|$)/.test(endpoint.replace(/^\/+/, ''));
