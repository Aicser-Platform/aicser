import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { contentSecurityPolicy, cspMode, newNonce } from '@/lib/security/contentSecurityPolicy';
import { getBackendUrlForProxy } from '@/utils/backendUrl';

/** Routes that don't require authentication. */
const PUBLIC_PATHS = [
  '/login',
  '/try',
  // The desktop app's sign-in through the browser: the page asks to sign in first when needed.
  '/desktop-sign-in',
  // Linking a Telegram to an account, or making one (the page asks to sign in when needed).
  '/telegram-link',
  // Bringing a second account into the one a person keeps (the page asks to sign in with it).
  '/account-merge',
  '/logout',
  '/reset-password',
  '/api/auth/',
  '/api/sandbox/',
  // Sign in with Telegram: the bot's Mini App lands on /tg, which posts Telegram's signed data here.
  '/tg',
  '/api/v1/telegram/login',
  '/discover',
  '/embed/',
  // Short share links: the page itself decides who may open one.
  '/s/',
  // Owned shop storefront (/store/{code}): the unguessable link code is the key. Buyers are not signed in.
  '/store',
  // Docs / Slides view links (the page asks the server, which checks approval and who may open it).
  '/o/',
  // App forms (the server checks the form's link: organization members only, or public).
  '/f/',
  // Payment links a business sends its customers (the token in the address is the key).
  '/pay/',
  // A customer's own page (bookings, what they owe): the signed token in the address is the key.
  '/c/',
  // Pages published from apps (a blog, directory, catalog, jobs, events): the server checks each page's link.
  '/p/',
  // Phone remote for a slide show: the token in the address is the key, the phone isn't signed in.
  '/remote/',
  // A phone as a shop counter's barcode scanner: the token in the address is the key, the phone isn't signed in.
  '/scan/',
  '/embedded/',
  '/health',
  // The service's public status page (no customer data).
  '/status',
  '/offline',
  '/invite/accept',
  '/invite/set-password',
  '/office/manifest.xml',
  // The taskpane signs in itself: inside Excel on the web there is no session cookie to redirect with.
  '/office/excel',
  // Collaboration sockets authenticate themselves (token in the handshake).
  '/socket.io',
  // MCP and its sign-in endpoints: clients send an API key or OAuth token, not a browser session.
  '/mcp',
  '/.well-known/oauth-',
  '/oauth/register',
  '/oauth/token',
  '/oauth/revoke',
];

/** Where Office hosts an add-in's taskpane. */
const OFFICE_HOSTS = ['https://*.officeapps.live.com', 'https://*.office.com', 'https://*.office365.com', 'https://*.cloud.microsoft', 'https://*.sharepoint.com'];

/** Telegram's web client shows Mini Apps (/tg, then /shop) inside its own page; its phone apps don't need this. */
const TELEGRAM_HOSTS = ['https://web.telegram.org'];
const TELEGRAM_PAGES = ['/tg', '/shop'];

/** Static asset prefixes — always allowed. */
const STATIC_PREFIXES = ['/_next/', '/public/', '/icons/', '/images/', '/favicon', '/sw.js', '/notebook/'];

/** Root public files (e.g. `/aiser-logo.png`) must not be auth-gated — Next/Image fetches them. */
const STATIC_FILE_RE =
  /\.(?:avif|png|jpe?g|gif|webp|svg|ico|js|mjs|css|woff2?|ttf|eot|mp4|webm|map|txt|json|webmanifest|wasm)$/i;

/**
 * Hosted, with trial workspaces on: a signed-out visit to / or /chat opens Ask on sample data.
 * It does not ask for an account first. A browser that has signed in to a real account is remembered
 * and sent to sign-in. Deep links still sign in.
 */
const GUEST_FIRST =
  ['1', 'true', 'yes'].includes((process.env.AISER_SANDBOX_ENABLED || '').trim().toLowerCase()) &&
  (process.env.NEXT_PUBLIC_AISER_DEPLOYMENT_MODE || '').trim().toLowerCase() === 'saas';
/** Set once this browser has been signed in to a real account: a returning person goes to sign-in. */
const RETURNING_COOKIE = 'aicser_returning';
/** Set by the server while a trial waits to be kept with another sign-in (no secret in it; the ticket is
 * its own httpOnly cookie on /api/sandbox). Lets a sign-up confirmed from an email link, in another tab,
 * still keep the trial. */
const KEEP_COOKIE = 'aicser_keep';

function opensAsk(request: NextRequest, pathname: string, search: string): boolean {
  if (!GUEST_FIRST || request.method !== 'GET' || request.cookies.get(RETURNING_COOKIE)) return false;
  return pathname === '/chat' || (pathname === '/' && !search);
}

/** The token's email, unverified: only used to tell a trial guest from an account (the server checks
 * tokens). '' for an account without one (Telegram); null when it isn't a token. */
function tokenEmail(token: string | undefined): string | null {
  const part = token?.split('.')[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
    const claims = JSON.parse(json) as { email?: unknown };
    return typeof claims.email === 'string' ? claims.email : '';
  } catch {
    return null;
  }
}

function isPublic(pathname: string): boolean {
  if (STATIC_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  if (STATIC_FILE_RE.test(pathname)) return true;
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) return true;
  return false;
}

/**
 * Origins allowed to call /api/* from a browser with the user's cookies: this app itself, its
 * public URL, and any listed in CORS_ALLOWED_ORIGINS (comma-separated). Every other site gets no
 * CORS headers, so the browser won't let it read responses (the login cookie is SameSite=Lax,
 * but sibling subdomains are same-site and would otherwise be let in). Embeds don't need CORS:
 * their pages are served from this origin.
 */
export function allowedCorsOrigin(origin: string | null, ownOrigin: string): string | null {
  if (!origin) return null;
  const normalize = (o: string) => o.trim().replace(/\/+$/, '').toLowerCase();
  const allowed = new Set(
    [ownOrigin, process.env.NEXT_PUBLIC_APP_URL || '', ...(process.env.CORS_ALLOWED_ORIGINS || '').split(',')]
      .map(normalize)
      .filter(Boolean)
  );
  return allowed.has(normalize(origin)) ? origin : null;
}

function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS, PATCH',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
}

/**
 * Sites allowed to frame an embed page, from its link token's allowed_domains claim. The claim
 * is read without checking the signature: a forged token can only loosen the header for a page
 * whose data requests it can't authorize anyway (the server verifies every token).
 */
function embedFrameAncestors(token: string | null): string[] {
  if (!token) return [];
  const part = token.split('.')[1];
  if (!part) return [];
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
    return frameAncestorsFor((JSON.parse(json) as { allowed_domains?: unknown }).allowed_domains);
  } catch {
    return [];
  }
}

/** frame-ancestors sources for a list of allowed domains (each site and its subdomains). */
function frameAncestorsFor(domains: unknown): string[] {
  if (!Array.isArray(domains)) return [];
  const hosts = new Set<string>();
  for (const d of domains) {
    const raw = String(d || '').trim().toLowerCase();
    if (!raw) continue;
    let host = '';
    try {
      host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname;
    } catch {
      continue;
    }
    if (/^[a-z0-9.-]+$/.test(host)) hosts.add(host);
  }
  return Array.from(hosts).flatMap((h) =>
    h === 'localhost' || h === '127.0.0.1' ? [`http://${h}:*`, `https://${h}:*`] : [`https://${h}`, `https://*.${h}`],
  );
}

const SHARE_LINK_PAGE = /^\/s\/([A-Za-z0-9]{1,16})$/;

/**
 * Sites allowed to frame a share link page (/s/{slug}), from the link's allowed_domains on the server. Browsers
 * enforce frame-ancestors on the page itself, not on the JSON it loads. None set (or no answer): no restriction,
 * as before; the page's own request still checks where it is shown.
 */
async function shareLinkFrameAncestors(slug: string): Promise<string[]> {
  try {
    const res = await fetch(`${getBackendUrlForProxy()}/api/share-links/frame/${encodeURIComponent(slug)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return [];
    return frameAncestorsFor(((await res.json()) as { allowed_domains?: unknown }).allowed_domains);
  } catch {
    return [];
  }
}

/**
 * A page response with its script policy (and, where a page may be framed by other sites, who may). Next reads the
 * nonce from the request's policy and puts it on its own scripts; our layout reads x-nonce for its inline one.
 */
function page(request: NextRequest, ancestors: string[] = [], rewriteTo?: URL): NextResponse {
  const { pathname } = request.nextUrl;
  const pass = (init?: Parameters<typeof NextResponse.next>[0]) =>
    rewriteTo ? NextResponse.rewrite(rewriteTo, init) : NextResponse.next(init);
  const framing = ancestors.length ? `frame-ancestors 'self' ${ancestors.join(' ')}` : null;
  const mode = cspMode();
  if (mode === 'off' || pathname.startsWith('/api/') || pathname.startsWith('/socket.io') || STATIC_PREFIXES.some((p) => pathname.startsWith(p)) || STATIC_FILE_RE.test(pathname)) {
    const plain = pass();
    if (framing) plain.headers.set('Content-Security-Policy', framing);
    return plain;
  }
  const nonce = newNonce();
  const policy = contentSecurityPolicy({
    nonce,
    ancestors: mode === 'enforce' ? ancestors : [],
    office: pathname.startsWith('/office/'),
    dev: process.env.NODE_ENV === 'development',
  });
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', policy);
  const response = pass({ request: { headers } });
  if (mode === 'report') {
    response.headers.set('Content-Security-Policy-Report-Only', policy);
    if (framing) response.headers.set('Content-Security-Policy', framing);
  } else {
    response.headers.set('Content-Security-Policy', policy);
  }
  return response;
}

/**
 * An organization's own address (shop.example.com, or a free name under the sites domain) shows one of its public
 * pages (server: domains/service.py). Only on a deployment that names its own hosts (AISER_APP_HOSTS), so the app
 * itself is never served at a customer's address: there, "/" is the page, the page's own paths work, the rest is 404.
 */
const APP_HOSTS = (process.env.AISER_APP_HOSTS || '')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);
const SITE_CACHE = new Map<string, { until: number; path: string | null }>();
const SITE_CACHE_MS = 60_000;

function requestHost(request: NextRequest): string {
  return (request.headers.get('host') || '').split(':')[0].trim().toLowerCase();
}

export function isSiteHost(host: string, appHosts: string[] = APP_HOSTS): boolean {
  if (!appHosts.length || !host || appHosts.includes(host)) return false;
  return !(host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost') || /^[\d.]+$/.test(host));
}

async function sitePath(host: string): Promise<string | null> {
  const hit = SITE_CACHE.get(host);
  if (hit && hit.until > Date.now()) return hit.path;
  let path: string | null = null;
  try {
    const res = await fetch(`${getBackendUrlForProxy()}/api/sites/resolve?host=${encodeURIComponent(host)}`, {
      cache: 'no-store',
      headers: process.env.AISER_SITES_SECRET ? { 'x-sites-secret': process.env.AISER_SITES_SECRET } : {},
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) {
      const found = ((await res.json()) as { path?: unknown }).path;
      path = typeof found === 'string' && /^\/(store|p|f)\/[^/]+$/.test(found) ? found : null;
    } else if (res.status !== 404) {
      return null; // the server is busy: don't remember "nothing here"
    }
  } catch {
    return null;
  }
  if (SITE_CACHE.size > 2000) SITE_CACHE.clear();
  SITE_CACHE.set(host, { until: Date.now() + SITE_CACHE_MS, path });
  return path;
}

/** What a request at an organization's address may reach: its page (at "/" or its own path), the assets and the
 * public API calls the page makes. */
export function siteRoute(pathname: string, path: string): { rewrite: string | null } | null {
  if (pathname === '/' || pathname === '') return { rewrite: path };
  if (pathname === path || pathname.startsWith(`${path}/`)) return { rewrite: null };
  // Where its flows go on: paying a request and a customer's own page (the token in the address is the key).
  if (SITE_FLOWS.some((p) => pathname.startsWith(p))) return { rewrite: null };
  return null;
}

const SITE_FLOWS = ['/pay/', '/c/'];
/** The public API the page makes its calls to (same origin): nothing that uses a signed-in session. */
const SITE_API = ['/api/apps/public-', '/api/apps/customer/', '/api/apps/marketplace/', '/api/billing/regional-prices'];

async function site(request: NextRequest, host: string): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith('/api/')) {
    return SITE_API.some((p) => pathname.startsWith(p))
      ? NextResponse.next()
      : NextResponse.json({ detail: 'Not found' }, { status: 404 });
  }
  if (STATIC_PREFIXES.some((p) => pathname.startsWith(p)) || STATIC_FILE_RE.test(pathname)) return NextResponse.next();
  const path = await sitePath(host);
  const route = path ? siteRoute(pathname, path) : null;
  if (!route) return new NextResponse('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
  return page(request, [], route.rewrite ? new URL(route.rewrite, request.url) : undefined);
}

/**
 * Next.js 16 proxy (formerly middleware).
 * Handles API CORS + auth cookie guard. Keep a single file under src/proxy.ts.
 */
export function proxy(request: NextRequest): NextResponse | Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const host = requestHost(request);
  if (isSiteHost(host)) return site(request, host);
  const origin = allowedCorsOrigin(request.headers.get('origin'), request.nextUrl.origin);

  // WebDAV (file managers mounting /api/dav/): its OPTIONS is a real request the server answers
  // (DAV header), and folders keep their trailing slash. Not a browser call, so no CORS.
  if (pathname === '/api/dav' || pathname.startsWith('/api/dav/')) {
    return NextResponse.next();
  }
  // Trailing slashes aren't redirected by Next (skipTrailingSlashRedirect, for WebDAV above), so
  // pages do it here: /dashboards/ → /dashboards.
  if (pathname.length > 1 && pathname.endsWith('/') && !pathname.startsWith('/api/')) {
    const url = new URL(request.url); // a plain URL: NextURL would keep the slash it was parsed with
    url.pathname = pathname.replace(/\/+$/, '') || '/';
    return NextResponse.redirect(url, 308);
  }

  if (request.method === 'OPTIONS' && pathname.startsWith('/api/')) {
    return new NextResponse(null, {
      status: 200,
      headers: { ...corsHeaders(origin), 'Access-Control-Max-Age': '86400' },
    });
  }

  if (pathname.startsWith('/api/')) {
    const response = NextResponse.next();
    Object.entries(corsHeaders(origin)).forEach(([k, v]) => response.headers.set(k, v));
    return response;
  }

  if (pathname.startsWith('/embed/')) {
    // Only the sites an embed was made for may show it: browsers refuse to render the page
    // inside any other site's iframe (Power BI, Tableau and Metabase restrict embeds this way).
    const ancestors = embedFrameAncestors(request.nextUrl.searchParams.get('token'));
    return page(request, ancestors);
  }

  if (pathname === '/office/excel') {
    // Excel on the web shows the add-in's taskpane inside its own page.
    return page(request, OFFICE_HOSTS);
  }

  if (pathname === '/tg') {
    return page(request, TELEGRAM_HOSTS);
  }

  const shareSlug = request.method === 'GET' ? SHARE_LINK_PAGE.exec(pathname)?.[1] : undefined;
  if (shareSlug) {
    return shareLinkFrameAncestors(shareSlug).then((ancestors) => page(request, ancestors));
  }

  if (isPublic(pathname)) return page(request);

  if (pathname.startsWith('/office/')) {
    // Excel on the web shows the add-in's taskpane inside its own page.
    const token = request.cookies.get('auth_token');
    return token ? page(request, OFFICE_HOSTS) : NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(pathname)}`, request.url));
  }

  const token = request.cookies.get('auth_token');
  if (!token && opensAsk(request, pathname, search)) {
    return NextResponse.redirect(new URL('/try?auto=1', request.url));
  }
  if (!token) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  if (TELEGRAM_PAGES.includes(pathname)) {
    return page(request, TELEGRAM_HOSTS);
  }
  const email = tokenEmail(token.value);
  const realAccount = email !== null && !email.endsWith('@sandbox.invalid');
  if (realAccount && request.method === 'GET' && request.cookies.get(KEEP_COOKIE) && (pathname === '/chat' || pathname === '/')) {
    // Signed in to their own account with a trial waiting: keep it. One shot: the flag goes with this redirect.
    const keep = NextResponse.redirect(new URL('/keep-workspace', request.url));
    keep.cookies.set(KEEP_COOKIE, '', { maxAge: 0, path: '/' });
    return keep;
  }
  if (pathname === '/') {
    // Straight to the app: the page at "/" would load all of it only to send them on.
    const ee = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());
    return NextResponse.redirect(new URL(ee ? '/chat' : '/dashboards', request.url));
  }
  const response = page(request);
  if (GUEST_FIRST && !request.cookies.get(RETURNING_COOKIE)) {
    if (realAccount) {
      response.cookies.set(RETURNING_COOKIE, '1', { maxAge: 400 * 86_400, path: '/', sameSite: 'lax', httpOnly: true });
    }
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static/|_next/image/|favicon\\.ico).*)'],
};
