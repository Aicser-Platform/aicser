import { currentPath, loginHref } from '@/lib/returnTo';
import { getBackendUrl } from './backendUrl';
import { getCeBearerToken, setCeBearerToken } from '@/auth/ce/bearerToken';
// Deep import — never `@/ee`. The EE barrel re-exports ChatPage and
// useConversationStore; those modules import fetchApi, which would cycle
// and leave ChatPanel undefined ("Something went wrong" on /chat).
import { getEeApiAuthToken } from '@/ee/auth/authClient';
import { allowedAfterTrial, isTrialEnded, markTrialEnded } from '@/lib/trialEnded';
import { liveSession } from '@/lib/live/session';
import { inSandbox } from '@/lib/sandboxMode';

/**
 * Structured API error with status code and parsed detail.
 * Thrown by fetchApi for non-OK responses.
 */
export class ApiError extends Error {
  status: number;
  detail: any;

  constructor(status: number, detail: any, rawText?: string) {
    // Extract a human-readable message:
    // 1. Plain string detail
    // 2. Object with message property
    // 3. FastAPI/Pydantic array: [{loc, msg, type}] → join msg fields
    // 4. Fallback: "Request failed (status)"
    let friendlyMsg: string;
    if (typeof detail === 'string' && detail.trim()) {
      friendlyMsg = detail.trim();
    } else if (typeof detail === 'object' && detail !== null && typeof detail.message === 'string') {
      friendlyMsg = detail.message;
    } else if (Array.isArray(detail) && detail.length > 0) {
      // FastAPI Pydantic validation errors: [{loc:[], msg:"...", type:"..."}]
      const msgs = detail
        .map((d: any) => {
          const msg = typeof d?.msg === 'string' ? d.msg : '';
          const loc = Array.isArray(d?.loc) ? d.loc.filter((l: any) => l !== 'body').join(' → ') : '';
          return loc ? `${loc}: ${msg}` : msg;
        })
        .filter(Boolean);
      friendlyMsg = msgs.length > 0 ? msgs.join('; ') : `Request failed (${status})`;
    } else {
      friendlyMsg = `Request failed (${status})`;
    }
    super(friendlyMsg);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

/**
 * Check if an error is a plan-limit 403 and, if so, show a Modal.warning
 * with an "Upgrade Plan" button. Returns true when handled.
 */
export function handlePlanLimitError(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 403) return false;
  if ((error as ApiError & { prompted?: boolean }).prompted) return true; // fetchApi already opened plans
  const detail = error.detail;
  const limitErrors = ['project_limit_reached', 'data_source_limit_reached', 'ai_credit_limit_reached', 'app_limit_reached'];
  if (!detail || !limitErrors.includes(detail.error)) return false;

  // Lazy-import antd Modal so this utility works without a direct antd dependency at import time
  // The layout's GlobalPricingModal (React, translated) explains it: plans on hosted billing,
  // "ask your administrator" on self-hosted installs. This used to be a hard-coded English modal.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('open-pricing-modal', {
        detail: { reason: typeof detail.message === 'string' ? detail.message : undefined, feature: detail.feature },
      }),
    );
  }
  return true;
}

/**
 * Check if an error is a plan-feature-gate 402 (require_plan_feature /
 * org_entitlement on the backend — e.g. embed_analytics, embed_white_label)
 * and, if so, show the same "Upgrade Plan" modal handlePlanLimitError uses.
 * Generic by design: this is the shape every require_plan_feature-gated
 * endpoint across the app already returns (feature/upgrade_required/
 * required_plan), not something embed-specific — a fix here covers every
 * future gated feature that reuses that dependency, not just embed.
 */
export function handleUpgradeRequiredError(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 402) return false;
  if ((error as ApiError & { prompted?: boolean }).prompted) return true; // fetchApi already opened plans
  const detail = error.detail;
  if (!detail || typeof detail !== 'object' || !detail.upgrade_required) return false;

  if (typeof window === 'undefined') return true;
  // The layout's GlobalPricingModal says it in the person's language (plans, or keep-your-work in a sandbox).
  window.dispatchEvent(new CustomEvent('open-pricing-modal', {
    detail: { reason: typeof detail.message === 'string' ? detail.message : undefined, feature: detail.feature },
  }));
  return true;
}

// When running in the browser prefer same-origin proxy so all frontend calls
// go through `/api/...` and benefit from cookie forwarding and CORS handling.
export const API_URL = ((): string => {
  if (typeof window !== 'undefined') return '/api';
  return getBackendUrl();
})();

// Server-side fallback when calling backend auth endpoints directly (SSR / Route Handlers).
export const AUTH_URL = process.env.NEXT_PUBLIC_AUTH_URL || getBackendUrl();

const getSelectedOrganizationId = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem('organization-storage');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (
      parsed?.state?.currentOrganization?.id ||
      parsed?.currentOrganization?.id ||
      null
    );
  } catch {
    return null;
  }
};

let eeTokenExchangePromise: Promise<string | null> | null = null;

async function exchangeEeTokenForAicserBearer(providerToken: string): Promise<string | null> {
  const { canAcceptAuthSession, getLogoutEpoch, isStaleLogoutEpoch } = await import('@/auth/logoutBarrier');
  if (!canAcceptAuthSession()) return null;

  const epochAtStart = getLogoutEpoch();
  if (!eeTokenExchangePromise) {
    eeTokenExchangePromise = fetch('/api/auth/token-exchange', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'supabase', token: providerToken }),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        if (isStaleLogoutEpoch(epochAtStart) || !canAcceptAuthSession()) return null;
        const data = (await res.json().catch(() => ({}))) as { access_token?: string };
        if (data.access_token) {
          setCeBearerToken(data.access_token);
          return data.access_token;
        }
        return null;
      })
      .finally(() => {
        eeTokenExchangePromise = null;
      });
  }
  return eeTokenExchangePromise;
}

/**
 * Shared request-building logic behind fetchApi/fetchApiBlob: resolves the
 * target URL (auth endpoints vs normal API, same-origin proxy vs direct) and
 * the auth/org headers (CE bearer token, or EE token-exchange fallback).
 * Extracted so blob-returning callers (e.g. PDF export downloads) don't have
 * to reimplement this auth logic to stay in sync with fetchApi.
 */
export async function buildApiRequest(
  endpoint: string,
  options: RequestInit,
): Promise<{ url: string; headers: Record<string, string> }> {
  // Don't set Content-Type for FormData - browser will set it automatically with boundary
  const isFormData = options.body instanceof FormData;
  const defaultHeaders: Record<string, string> = isFormData
    ? {}
    : {
        'Content-Type': 'application/json',
      };

  if (typeof window !== 'undefined') {
    const live = liveSession();
    if (live) defaultHeaders['X-Live-Session'] = live;
    const organizationId = getSelectedOrganizationId();
    if (organizationId) {
      defaultHeaders['X-Organization-Id'] = organizationId;
    }

    // Sent on every request so the AI backend can ground "today"/"this week"
    // in the user's actual local date instead of only UTC. Intl's resolved
    // timeZone needs no permission prompt (unlike geolocation) and is
    // supported in every browser this app already targets.
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) {
        defaultHeaders['X-Client-Timezone'] = tz;
      }
    } catch {
      /* Intl unavailable — omit the header, backend falls back to UTC */
    }

    // CE bearer token (sessionStorage) always takes priority — it carries the
    // database user UUID and is set after both CE login and EE token-exchange.
    const ce = getCeBearerToken();
    if (ce) {
      defaultHeaders['Authorization'] = `Bearer ${ce}`;
    } else {
      // EE fallback: use raw Supabase session (pre-exchange or Keycloak flow).
      // Skip during logout — exchanging here re-mints the session and auto-logs back in.
      try {
        const { canAcceptAuthSession } = await import('@/auth/logoutBarrier');
        if (!canAcceptAuthSession()) {
          /* intentional no-op during logout */
        } else {
          const eeToken = await getEeApiAuthToken();
          if (eeToken) {
            const exchanged = await exchangeEeTokenForAicserBearer(eeToken);
            defaultHeaders['Authorization'] = `Bearer ${exchanged || eeToken}`;
          }
        }
      } catch (error) {
        console.warn('Failed to get EE auth session:', error);
      }
    }
  }

  // Normalize endpoint: remove leading/trailing slashes and handle double 'api/' prefix
  let normalizedEndpoint = endpoint.replace(/^\/+/, '').replace(/\/+$/, '');
  // If endpoint already starts with 'api/', remove it to avoid double prefix when API_URL is '/api'
  if (normalizedEndpoint.startsWith('api/') && API_URL === '/api') {
    normalizedEndpoint = normalizedEndpoint.substring(4); // Remove 'api/' prefix
  }

  // Determine which base URL to use based on the endpoint
  const isAuthEndpoint =
    normalizedEndpoint.startsWith('v1/enterprise/auth/') ||
    normalizedEndpoint.startsWith('enterprise/auth/') ||
    normalizedEndpoint.startsWith('v1/organizations/') ||
    normalizedEndpoint.startsWith('v1/projects/') ||
    normalizedEndpoint.startsWith('v1/pricing') ||
    normalizedEndpoint.startsWith('v1/ai-usage/');

  const baseUrl = isAuthEndpoint ? (typeof window !== 'undefined' ? '' : AUTH_URL) : API_URL;

  // When calling auth endpoints from the browser, use the same-origin proxy
  // at `/api/auth/...` to ensure proper routing.
  const url =
    isAuthEndpoint && typeof window !== 'undefined'
      ? `/api/auth/${normalizedEndpoint}`
      : `${baseUrl}/${normalizedEndpoint}`;

  return { url, headers: defaultHeaders };
}

/**
 * API fetch utility with automatic JSON parsing.
 *
 * Supabase Bearer when enabled; else CE JWT from sessionStorage as Bearer (same secret as auth_token cookie).
 * Returns parsed JSON response.
 *
 * @param endpoint - API endpoint path
 * @param options - Fetch options
 * @returns Parsed JSON data
 */
export const fetchApi = async <T = any>(endpoint: string, options: RequestInit = {}): Promise<T> => {
  if (isTrialEnded() && !allowedAfterTrial(endpoint)) {
    throw new ApiError(403, { code: 'sandbox_ended', message: 'This trial has ended.' });
  }
  try {
    return await fetchApiOnce<T>(endpoint, options);
  } catch (error) {
    if (error instanceof ApiError) promptForGate(error, endpoint, options.method);
    throw error;
  }
};

/**
 * A gate the person can move past opens its prompt here, for every caller: a trial's edge → keep your work (sign up);
 * a plan limit or a plan feature → plans, with the Team trial. The error is marked ``prompted`` (the helpers below
 * don't prompt twice) and the screen's own error toast repeating it is dropped (lib/ui/gatePrompts).
 */
/** Prompts a gate opens by itself wait this long before another, so a busy page never stacks them. */
export const GATE_PROMPT_COOLDOWN_MS = 60_000;
let lastGatePromptAt = Number.NEGATIVE_INFINITY;

const PLAN_LIMIT_ERRORS = ['project_limit_reached', 'data_source_limit_reached', 'ai_credit_limit_reached', 'app_limit_reached'];

/** Tests only. */
export function resetGatePrompts(): void {
  lastGatePromptAt = Number.NEGATIVE_INFINITY;
}

export function promptForGate(error: ApiError, endpoint = '', method = 'GET', now = Date.now()): void {
  if (typeof window === 'undefined' || (error as ApiError & { prompted?: boolean }).prompted) return;
  const detail = error.detail && typeof error.detail === 'object' ? error.detail : {};
  const code = typeof detail.code === 'string' ? detail.code : '';
  const sandboxGate = error.status === 403 && code.startsWith('sandbox_');
  const planGate =
    (error.status === 403 && PLAN_LIMIT_ERRORS.includes(detail.error)) || error.status === 402;
  if (!sandboxGate && !planGate) return;
  if (code === 'sandbox_ended') {
    // Over: the app closes behind one page instead (TrialGate).
    markTrialEnded();
    (error as ApiError & { prompted?: boolean }).prompted = true;
    return;
  }
  const mark = () => {
    (error as ApiError & { prompted?: boolean }).prompted = true;
    // The screen's own error toast repeating the gate is dropped (lib/ui/gatePrompts).
    void import('@/lib/ui/gatePrompts').then(({ noteGatePrompt }) => noteGatePrompt(error.message));
  };
  // Only something the person did opens a prompt: a page loading or refreshing in the background shows its own
  // locked state instead. And one prompt at a time: another waits out the cooldown.
  const asked = method.toUpperCase() !== 'GET';
  if (!asked || now - lastGatePromptAt < GATE_PROMPT_COOLDOWN_MS) {
    mark();
    return;
  }
  lastGatePromptAt = now;
  if (sandboxGate || inSandbox()) {
    // A try-it workspace hit its edge (sharing, own data, invitations, a feature its plan leaves out): offer to keep
    // the work right here, never plans. SaveWorkDialog (useSandboxStatus.askToKeepWork) listens; the event name is
    // repeated so this module stays free of hooks.
    const reason = code === 'sandbox_invites_used' || endpoint.includes('invitation') ? 'invite'
        : endpoint.includes('share') || endpoint.includes('embed') ? 'share'
          : /(?:^|\/)data\//.test(endpoint) ? 'connect' : 'blocked';
    window.dispatchEvent(new CustomEvent('aicser:sandbox-save', { detail: { reason } }));
  } else {
    window.dispatchEvent(new CustomEvent('open-pricing-modal', {
      detail: {
        reason: error.status === 402 ? error.message : typeof detail.message === 'string' ? detail.message : undefined,
        feature: typeof detail.feature === 'string' ? detail.feature : undefined,
      },
    }));
  }
  mark();
}

/** GETs in flight, by URL and the headers that change the answer: a second identical GET while the first is on its
 * way shares it (the app shell asks for some of the same things from several places as a page opens). */
const inFlight = new Map<string, Promise<unknown>>();

/** Read-mostly answers the shell asks for from several places on every page (settings, profile, menu, branding,
 * plan): a settled answer is reused for a few seconds instead of asking again. Any change (a non-GET) forgets them
 * all, so an edit is never followed by a stale read. */
const RECENT_MS = 15_000;
const REUSABLE = /\/(users\/(settings|profile)|organizations\/me\/(menu|branding)|licensing\/status|pricing\/features)(\?|$)/;
const recent = new Map<string, { at: number; data: unknown }>();
const copy = <T,>(data: T): T =>
  (typeof structuredClone === 'function' && data !== null && typeof data === 'object' ? structuredClone(data) : data);

const fetchApiOnce = async <T = any>(endpoint: string, options: RequestInit = {}): Promise<T> => {
  const { url, headers: defaultHeaders } = await buildApiRequest(endpoint, options);
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' || options.body || options.signal) {
    if (method !== 'GET') recent.clear();
    return fetchApiNetwork<T>(url, defaultHeaders, options, endpoint);
  }
  const merged = { ...defaultHeaders, ...(options.headers as Record<string, string> | undefined) };
  const key = [url, merged.Authorization ?? merged.authorization ?? '', merged['X-Organization-Id'] ?? merged['x-organization-id'] ?? ''].join('\n');
  const reusable = REUSABLE.test(url);
  const kept = reusable ? recent.get(key) : undefined;
  if (kept && Date.now() - kept.at < RECENT_MS) return copy(kept.data as T);
  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) {
    // Each caller gets its own copy, so one changing the data can't change another's.
    return copy(await pending);
  }
  const request = fetchApiNetwork<T>(url, defaultHeaders, options, endpoint);
  inFlight.set(key, request);
  try {
    const data = await request;
    if (reusable) recent.set(key, { at: Date.now(), data: copy(data) });
    return data;
  } finally {
    inFlight.delete(key);
  }
};

const fetchApiNetwork = async <T = any>(url: string, defaultHeaders: Record<string, string>, options: RequestInit, endpoint = url): Promise<T> => {
  const response = await fetch(url, {
    ...options,
    credentials: 'include',
    cache: 'no-store', // Prevent 304 cached responses — conversations/messages must be fresh
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
  });

  // Check if response is ok
  if (!response.ok) {
    const errorText = await response.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(errorText);
    } catch {
      // not JSON — leave parsed as null
    }

    // A trial's edge: {"detail": "…", "code": "sandbox_<reason>"} — keep the code for promptForGate.
    if (parsed && typeof parsed.code === 'string' && parsed.code.startsWith('sandbox_')) {
      const message = typeof parsed.detail === 'string' ? parsed.detail : String(parsed.message || '');
      throw new ApiError(response.status, { code: parsed.code, message }, errorText);
    }

    // App-level validation envelope: { error, message, details[] }
    if (
      parsed &&
      parsed.error === 'validation_error' &&
      Array.isArray(parsed.details)
    ) {
      throw new ApiError(response.status, parsed, errorText);
    }

    // FastAPI structured errors: {"detail": { "error": "...", "message": "..." }}
    if (parsed && typeof parsed.detail === 'object' && parsed.detail !== null) {
      throw new ApiError(response.status, parsed.detail, errorText);
    }

    // Pydantic field errors: { detail: [{ loc, msg }] }
    if (parsed && Array.isArray(parsed.detail) && parsed.detail.length) {
      throw new ApiError(response.status, parsed.detail, errorText);
    }

    // Flat envelope from the global handler: { error: code, message, details? }. Keep the
    // human message and any structured fields — a 402 carries upgrade_required/required_plan,
    // which handleUpgradeRequiredError needs to show the upgrade prompt.
    // The organization's sign-in rules (server: security_policy.py): send the person where they can act.
    if (parsed && typeof parsed.error === 'string' && typeof window !== 'undefined') {
      const here = window.location.pathname + window.location.search;
      if (parsed.error === 'two_step_required' && !here.startsWith('/settings')) {
        window.location.assign('/settings?tab=security&two_step=required');
      } else if (['session_expired', 'session_idle', 'ip_not_allowed', 'account_suspended'].includes(parsed.error) && !here.startsWith('/login')) {
        window.location.assign(loginHref(currentPath(), parsed.error));
      }
    }
    if (parsed && typeof parsed.message === 'string' && parsed.message.trim() && typeof parsed.error === 'string') {
      const extra = parsed.details && typeof parsed.details === 'object' && !Array.isArray(parsed.details) ? parsed.details : {};
      const structured = {
        ...extra,
        error: parsed.error,
        message: parsed.message,
        ...(response.status === 402 ? { upgrade_required: true } : {}),
      };
      throw new ApiError(response.status, structured, errorText);
    }

    // Simple detail string or error string
    let message = errorText;
    if (parsed && typeof parsed.detail === 'string') {
      message = parsed.detail;
    } else if (
      parsed &&
      typeof parsed.error === 'string' &&
      parsed.error === 'internal_server_error' &&
      typeof parsed.message === 'string' &&
      parsed.message.trim()
    ) {
      message = parsed.message;
    } else if (parsed && typeof parsed.message === 'string' && parsed.message.trim()) {
      message = parsed.message;
    } else if (parsed && typeof parsed.error === 'string') {
      message = parsed.error;
    }
    throw new ApiError(response.status, message, errorText);
  }

  // Handle 204 No Content
  if (response.status === 204) {
    return null as T;
  }

  // 304 Not Modified has empty body — would fail JSON parse; treat as error and retry
  if (response.status === 304) {
    throw new Error('API returned 304 (cached) — please retry');
  }

  // Something new was saved (a chart or dashboard created): a try-it workspace takes this as the
  // moment to offer keeping the work. Nothing else listens.
  if ((options.method || 'GET').toUpperCase() === 'POST' && SAVED_COLLECTION.test(endpoint) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('aicser:saved'));
  }

  // Parse and return JSON
  return (await response.json()) as T;
};

/** Creating a chart or a dashboard: a POST to the collection itself. */
const SAVED_COLLECTION = /(?:^|\/)(?:charts|dashboards(?:\/from-template)?)\/?(?:\?|$)/;

/**
 * Same auth/routing as fetchApi, but for endpoints that return a binary
 * file (PDF/PNG/HTML export) rather than JSON — e.g. the server-side
 * Playwright export endpoints (reports/{id}/{id}/export,
 * dashboards/{id}/export). Returns the blob plus the filename from the
 * response's Content-Disposition header, if the server sent one.
 */
export const fetchApiBlob = async (
  endpoint: string,
  options: RequestInit = {},
): Promise<{ blob: Blob; filename: string | null }> => {
  const { url, headers: defaultHeaders } = await buildApiRequest(endpoint, options);

  const response = await fetch(url, {
    ...options,
    credentials: 'include',
    cache: 'no-store',
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    let message = errorText || `Request failed (${response.status})`;
    try {
      const parsed = JSON.parse(errorText);
      if (typeof parsed?.detail === 'string') message = parsed.detail;
      else if (typeof parsed?.message === 'string') message = parsed.message;
    } catch {
      /* not JSON — use raw text */
    }
    throw new ApiError(response.status, message, errorText);
  }

  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match ? match[1] : null;

  return { blob: await response.blob(), filename };
};
