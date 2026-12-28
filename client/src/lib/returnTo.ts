/**
 * Where someone was going when sign-in got in the way: a link a colleague shared (an app, a dashboard, a file) or an
 * invitation. It goes along as ?next= and is also held on this browser for an hour, because Google, Microsoft,
 * Keycloak and an email's confirmation link come back to /login without it.
 *
 * Only a page of this app is ever kept (the server's src/shared/app_paths.py keeps the same rules): never another site,
 * never a sign-in page (a loop).
 */

const HELD = 'aicser.returnTo';
const LIFETIME_MS = 60 * 60 * 1000;
const MAX_LENGTH = 512;
const NOT_PAGES = ['/api/', '/login', '/logout', '/auth/', '/oauth/'];
// eslint-disable-next-line no-control-regex -- control characters are exactly what this refuses
const UNSAFE = /[\u0000-\u0020\u007f\\]/;

/** ``path`` when it is a page of this app (``/apps?app=…``), else null. */
export function safeReturnPath(path: string | null | undefined): string | null {
  if (typeof path !== 'string') return null;
  const p = path.trim();
  if (!p || p.length > MAX_LENGTH || !p.startsWith('/') || p.startsWith('//') || UNSAFE.test(p)) return null;
  let url: URL;
  try {
    url = new URL(p, 'https://app.invalid');
  } catch {
    return null;
  }
  if (url.origin !== 'https://app.invalid') return null;
  const lowered = url.pathname.toLowerCase();
  if (NOT_PAGES.some((n) => lowered === n.replace(/\/$/, '') || lowered.startsWith(n))) return null;
  return p;
}

/** The page someone is on now, to come back to. */
export function currentPath(): string | null {
  if (typeof window === 'undefined') return null;
  const { pathname, search, hash } = window.location;
  return safeReturnPath(`${pathname}${search}${hash}`);
}

/** The sign-in page that comes back to ``path`` (default: the page they are on). */
export function loginHref(path: string | null = currentPath(), reason?: string): string {
  const q = new URLSearchParams();
  const next = safeReturnPath(path);
  if (next) q.set('next', next);
  if (reason) q.set('reason', reason);
  const s = q.toString();
  return s ? `/login?${s}` : '/login';
}

/** Keep ``path`` on this browser before leaving for another site to sign in. */
export function holdReturnPath(path: string | null | undefined): void {
  const next = safeReturnPath(path);
  if (!next || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HELD, JSON.stringify({ path: next, at: Date.now() }));
  } catch {
    // private browsing without storage: ?next= still carries it where it can
  }
}

/** The held page, once: it is forgotten as it is read, and after an hour. */
export function takeReturnPath(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(HELD);
    window.localStorage.removeItem(HELD);
    if (!raw) return null;
    const held = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof held.at !== 'number' || Date.now() - held.at > LIFETIME_MS) return null;
    return safeReturnPath(typeof held.path === 'string' ? held.path : null);
  } catch {
    return null;
  }
}
