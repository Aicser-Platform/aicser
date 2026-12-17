'use client';

import { TwoFactorRequiredError, clearPendingTwoFactor, rememberTwoFactor } from '@/auth/twoFactor';
import { create } from 'zustand';
import { getAuthActions } from '@/auth/authProvider';
import type { SignupResult } from '@/auth/types';
import { setCeBearerToken, getCeBearerToken, clearCeBearerToken } from '@/auth/ce/bearerToken';
import { resetWorkspaceScope } from '@/utils/resetWorkspaceScope';
import { getEeApiAuthToken } from '@/ee/auth/authClient';
import {
  beginLogout,
  endLogout,
  canAcceptAuthSession,
  getLogoutEpoch,
  isStaleLogoutEpoch,
  clearIntentionalLogout,
} from '@/auth/logoutBarrier';

interface AppUser {
  id: string;
  email: string;
  username?: string;
  name?: string;
  /** The first name from their profile, for greetings. */
  first_name?: string;
  user_id?: string;
  user_metadata?: Record<string, unknown>;
}

export interface AuthSession {
  access_token?: string;
  [key: string]: unknown;
}

export interface AuthState {
  user: AppUser | null;
  session: AuthSession | null;
  isAuthenticated: boolean;
  authLoading: boolean;
  actionLoading: boolean;
  loginError: string | null;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, username: string, password: string) => Promise<SignupResult>;
  forgotPassword: (email: string) => Promise<string | undefined>;
  logout: () => Promise<void>;
  setLoginError: (v: string | null) => void;
  clearLoginError: () => void;
  setSession: (session: AuthSession | null) => void;
  init: () => () => void;
}

function userFromMePayload(j: {
  id?: unknown;
  user_id?: unknown;
  email?: unknown;
  username?: unknown;
  name?: unknown;
  full_name?: unknown;
  first_name?: unknown;
  last_name?: unknown;
  user_metadata?: Record<string, unknown>;
}): AppUser | null {
  if (j?.id == null) return null;
  const firstName = String(j.first_name ?? '').trim();
  const lastName = String(j.last_name ?? '').trim();
  const combinedName = [firstName, lastName].filter(Boolean).join(' ');
  const meta = (j.user_metadata || {}) as Record<string, unknown>;
  const metaName = String(meta.full_name || meta.name || '').trim();
  const name = String(j.name || j.full_name || combinedName || metaName || '').trim();

  return {
    id: String(j.id),
    user_id: j.user_id != null ? String(j.user_id) : undefined,
    email: String(j.email ?? ''),
    username: j.username != null ? String(j.username) : undefined,
    name: name || undefined,
    first_name: firstName || undefined,
    user_metadata: j.user_metadata,
  };
}

function meHeaders(): HeadersInit {
  const h: Record<string, string> = {};
  const ce = getCeBearerToken();
  if (ce) h['Authorization'] = `Bearer ${ce}`;
  return h;
}

async function ensureAicserBearerFromEeSession(): Promise<void> {
  if (!canAcceptAuthSession()) return;
  if (getCeBearerToken()) return;
  const epochAtStart = getLogoutEpoch();
  const providerToken = await getEeApiAuthToken().catch(() => null);
  if (!providerToken) return;
  if (!canAcceptAuthSession() || isStaleLogoutEpoch(epochAtStart)) return;

  const res = await fetch('/api/auth/token-exchange', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'supabase', token: providerToken }),
  });
  if (!res.ok) return;
  if (!canAcceptAuthSession() || isStaleLogoutEpoch(epochAtStart)) return;

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    two_factor_required?: boolean;
    login_token?: string;
  };
  if (data.two_factor_required && data.login_token) {
    rememberTwoFactor(data.login_token);
    return;
  }
  if (data.access_token && canAcceptAuthSession() && !isStaleLogoutEpoch(epochAtStart)) {
    setCeBearerToken(data.access_token);
  }
}

async function fetchMeWithRetry(maxAttempts = 4): Promise<AppUser | null> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (!canAcceptAuthSession()) return null;
    try {
      await ensureAicserBearerFromEeSession();
      if (!canAcceptAuthSession()) return null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      const sent = getCeBearerToken();
      const res = await fetch('/api/auth/me', {
        credentials: 'include',
        headers: meHeaders(),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!canAcceptAuthSession()) return null;
      if (!res.ok) {
        if (res.status === 401) {
          // Signed out on the server: the token that was just refused isn't kept.
          if (sent && getCeBearerToken() === sent) clearCeBearerToken();
          return null;
        }
        throw new Error(`auth/me ${res.status}`);
      }
      const j = (await res.json()) as { access_token?: string; id?: unknown };
      if (!canAcceptAuthSession()) return null;
      if (typeof j.access_token === 'string' && j.access_token) {
        setCeBearerToken(j.access_token);
      }
      return userFromMePayload(j);
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 250 * 2 ** attempt));
      }
    }
  }
  if (lastError) console.warn('[auth] /api/auth/me failed after retries:', lastError);
  return null;
}

/** Who was signed in, kept beside the tab's token: a reload opens the page at once while /auth/me confirms it. */
const USER_KEY = 'aicser_signed_in_user';

function rememberedUser(): AppUser | null {
  try {
    const token = getCeBearerToken();
    const user = JSON.parse(sessionStorage.getItem(USER_KEY) || 'null') as AppUser | null;
    if (!token || !user?.id) return null;
    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number; sub?: unknown; id?: unknown };
    const same = [claims.sub, claims.id].some((v) => v != null && String(v) === user.id);
    return same && typeof claims.exp === 'number' && claims.exp * 1000 > Date.now() + 10_000 ? user : null;
  } catch {
    return null;
  }
}

function sessionFromBearer(): AuthSession | null {
  const ce = getCeBearerToken();
  return ce ? { access_token: ce } : null;
}

/** Cancels the active init() fetch when logout starts. */
let cancelActiveInit: (() => void) | null = null;

export const useAuthStore = create<AuthState>()((set) => ({
  user: null,
  session: null,
  isAuthenticated: false,
  authLoading: true,
  actionLoading: false,
  loginError: null,

  init: () => {
    let cancelled = false;
    cancelActiveInit = () => {
      cancelled = true;
    };
    const known = canAcceptAuthSession() ? rememberedUser() : null;
    if (known) set({ user: known, isAuthenticated: true, authLoading: false, session: sessionFromBearer() });
    fetchMeWithRetry()
      .then((user) => {
        if (cancelled || !canAcceptAuthSession()) return;
        set((state) => {
          if (user) {
            return { user, isAuthenticated: true, authLoading: false, session: sessionFromBearer() };
          }
          // Keep session from a recent login if /me failed transiently (backend reload).
          // Never keep it across an intentional logout (bearer already cleared).
          if (state.isAuthenticated && state.user && getCeBearerToken()) {
            return { authLoading: false };
          }
          return { user: null, isAuthenticated: false, authLoading: false, session: null };
        });
      })
      .catch(() => {
        if (cancelled || !canAcceptAuthSession()) return;
        set((state) =>
          state.isAuthenticated && state.user && getCeBearerToken()
            ? { authLoading: false }
            : { authLoading: false, isAuthenticated: false, user: null, session: null }
        );
      });
    return () => {
      cancelled = true;
      if (cancelActiveInit) cancelActiveInit = null;
    };
  },

  login: async (email, password) => {
    set({ loginError: null, actionLoading: true });
    try {
      await getAuthActions().login(email, password);
      clearIntentionalLogout();
      resetWorkspaceScope();
      const res = await fetch('/api/auth/me', { credentials: 'include', headers: meHeaders() });
      const j = res.ok ? ((await res.json()) as { access_token?: string; id?: unknown }) : {};
      if (typeof j.access_token === 'string' && j.access_token) setCeBearerToken(j.access_token);
      const user = userFromMePayload(j);
      set({ user, isAuthenticated: !!user, session: sessionFromBearer() });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Login failed';
      if (!(e instanceof TwoFactorRequiredError)) set({ loginError: msg });
      throw e;
    } finally {
      set({ actionLoading: false });
    }
  },

  signup: async (email, username, password) => {
    set({ loginError: null, actionLoading: true });
    try {
      const result = await getAuthActions().signup(email, username, password);
      if (result.is_verified) {
        clearIntentionalLogout();
        resetWorkspaceScope();
        const res = await fetch('/api/auth/me', { credentials: 'include', headers: meHeaders() });
        const j = res.ok ? ((await res.json()) as { access_token?: string; id?: unknown }) : {};
        if (typeof j.access_token === 'string' && j.access_token) setCeBearerToken(j.access_token);
        const user = userFromMePayload(j);
        set({ user, isAuthenticated: !!user, session: sessionFromBearer() });
      }
      return result;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Signup failed';
      // Field-level username/email failures are shown under the input; keep the banner clear.
      const lower = msg.toLowerCase();
      const fieldLevel =
        lower.includes('username') ||
        (lower.includes('email') &&
          (lower.includes('already') ||
            lower.includes('registered') ||
            lower.includes('exists') ||
            lower.includes('valid') ||
            lower.includes('invalid')));
      set({ loginError: fieldLevel ? null : msg });
      throw e;
    } finally {
      set({ actionLoading: false });
    }
  },

  forgotPassword: async (email) => {
    return getAuthActions().forgotPassword(email);
  },

  logout: async () => {
    clearPendingTwoFactor();
    const epoch = beginLogout();
    cancelActiveInit?.();
    clearCeBearerToken();
    set({ user: null, isAuthenticated: false, session: null, authLoading: false });
    try {
      await getAuthActions().logout();
    } finally {
      // Defeat late token-exchange that raced during provider signOut
      clearCeBearerToken();
      resetWorkspaceScope();
      set({ user: null, isAuthenticated: false, session: null, authLoading: false });
      endLogout(epoch);
    }
  },

  setLoginError: (v) => set({ loginError: v }),
  clearLoginError: () => set({ loginError: null }),
  setSession: (session) => set({ session }),
}));

if (typeof window !== 'undefined') {
  useAuthStore.subscribe((s) => {
    if (s.authLoading) return;
    try {
      if (s.isAuthenticated && s.user) sessionStorage.setItem(USER_KEY, JSON.stringify(s.user));
      else sessionStorage.removeItem(USER_KEY);
    } catch {
      // only a convenience
    }
  });
}

export const useAuth = useAuthStore;
