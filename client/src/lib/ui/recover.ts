/** What a page does when it breaks for a reason the person can't fix by reading an error: a newer version of the app
 * was published (its old chunks are gone, so reload once), or the session ended (sign in again, back to this page). */
import { loginHref } from '@/lib/returnTo';

const RELOADED = 'aicser-reloaded-at';

/** The app was updated while this tab was open: a script or style it asks for no longer exists. */
export function isStaleApp(error: unknown): boolean {
  const e = error as { name?: string; message?: string } | null;
  const text = `${e?.name ?? ''} ${e?.message ?? String(error ?? '')}`;
  return /ChunkLoadError|loading (css )?chunk .+ failed|failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module/i.test(text);
}

/** The session ended or was never there (an API answer of 401). */
export function isSignedOut(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 401;
}

/** Too many tries in a short time (an API answer of 429). */
export function isOverLimit(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 429;
}

/** Reloads to pick up the new version, at most once every 30 seconds, so a page that keeps failing shows its error
 * instead of reloading for ever. True when it reloads. */
export function reloadForNewVersion(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOADED) || 0);
    if (now - last < 30_000) return false;
    window.sessionStorage.setItem(RELOADED, String(now));
  } catch {
    /* private mode: reload anyway, once per page load */
  }
  window.location.reload();
  return true;
}

/** Sends the person to sign in, coming back to this page afterwards. */
export function goSignIn(): void {
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    window.location.assign(loginHref(undefined, 'session_expired'));
  }
}

/** What to do for an error that broke a page: 'reload', 'sign_in', or 'show' (the calm error card). */
export function recoverFrom(error: unknown): 'reload' | 'sign_in' | 'show' {
  if (isStaleApp(error)) return reloadForNewVersion() ? 'reload' : 'show';
  if (isSignedOut(error)) {
    goSignIn();
    return 'sign_in';
  }
  return 'show';
}
