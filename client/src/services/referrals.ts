import { claimReferral } from '@/services/shareLinks';

const STORAGE_KEY = 'aicser_pending_referral_v1';
const MAX_AGE_MS = 30 * 86_400_000;

export type PendingReferral = {
  code: string;
  sourceSlug?: string;
  capturedAt: number;
};

/** Capture `?ref=` (and optional `?from=` slug) from a URL search string into localStorage. */
export function captureReferralFromSearch(search: string, fallbackSlug?: string): PendingReferral | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(search);
  const code = (params.get('ref') || '').trim().slice(0, 24);
  if (!code) return null;
  const sourceSlug = (params.get('from') || fallbackSlug || '').trim().slice(0, 16) || undefined;
  const entry: PendingReferral = { code, sourceSlug, capturedAt: Date.now() };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore private-mode storage failures.
  }
  return entry;
}

export function getPendingReferral(): PendingReferral | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingReferral;
    if (!parsed?.code || Date.now() - Number(parsed.capturedAt || 0) > MAX_AGE_MS) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingReferral(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

/** Claim any stored referral code once the user is signed in; safe to call on dashboard mount. */
export async function claimPendingReferralIfAuthenticated(): Promise<boolean> {
  const pending = getPendingReferral();
  if (!pending) return false;
  try {
    await claimReferral(pending.code, pending.sourceSlug);
    clearPendingReferral();
    return true;
  } catch {
    // Keep stored if unauthenticated or transient network error; retry on next session.
    return false;
  }
}
