import { NextRequest, NextResponse } from 'next/server';
import { pipeTolerantStream } from '@/app/api/lib/streamProxy';
import { fetchBackendWithRetry } from '@/utils/backendFetch';
import { getBackendUrlForProxy } from '@/utils/backendUrl';
import { appendUpstreamSetCookies, buildProxyAuthHeaders } from '@/utils/proxyAuthHeaders';

export type ProxyContext = { params: Promise<{ path?: string[] | string }> };
type LooseProxyContext = { params?: Promise<{ path?: string[] | string }> | { path?: string[] | string } };

export interface BackendProxyOptions {
  /** Upstream path prefix on FastAPI, e.g. '/api/alerts' or '/charts'. */
  upstreamPrefix: string;
  /** Append a trailing slash when the catch-all path is empty (e.g. '/api/dashboards/'). */
  trailingSlashWhenEmpty?: boolean;
  /** Per-attempt timeout in ms for non-SSE requests (default 60s). */
  timeoutMs?: number;
  /** Optional path validator returning a NextResponse error before forwarding. */
  validatePath?: (path: string) => NextResponse | null;
}

const PASS_THROUGH_RESPONSE_HEADERS = [
  'content-type',
  'content-disposition',
  'cache-control',
  'etag',
  'content-range',
  'accept-ranges',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
] as const;

async function resolvePath(context?: LooseProxyContext): Promise<string> {
  const raw = context?.params;
  const resolved = raw && typeof (raw as Promise<unknown>).then === 'function' ? await raw : raw;
  const seg = (resolved as { path?: string[] | string } | undefined)?.path;
  if (Array.isArray(seg)) return seg.join('/');
  return typeof seg === 'string' ? seg : '';
}

function buildTargetUrl(request: NextRequest, path: string, opts: BackendProxyOptions): string {
  const base = getBackendUrlForProxy().replace(/\/$/, '');
  const prefix = opts.upstreamPrefix.startsWith('/') ? opts.upstreamPrefix : `/${opts.upstreamPrefix}`;
  const cleanPrefix = prefix.replace(/\/$/, '');
  const cleanPath = path.replace(/^\/+/, '');
  const upstreamPath = cleanPath
    ? `${cleanPrefix}/${cleanPath}`
    : opts.trailingSlashWhenEmpty
      ? `${cleanPrefix}/`
      : cleanPrefix;
  const search = request.nextUrl?.search ?? new URL(request.url).search;
  return `${base}${upstreamPath}${search}`;
}

export async function proxyToBackend(
  request: NextRequest,
  context: LooseProxyContext | undefined,
  opts: BackendProxyOptions,
): Promise<NextResponse> {
  const path = await resolvePath(context);
  if (opts.validatePath) {
    const invalid = opts.validatePath(path);
    if (invalid) return invalid;
  }

  const targetUrl = buildTargetUrl(request, path, opts);
  const headers = new Headers();
  const authHeaders = buildProxyAuthHeaders(request);
  for (const [k, v] of Object.entries(authHeaders)) {
    headers.set(k, v);
  }
  for (const name of ['content-type', 'accept', 'range', 'idempotency-key', 'x-live-session']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  if (hasBody && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  const isEventStreamRequest =
    path.endsWith('/events') || Boolean(request.headers.get('accept')?.includes('text/event-stream'));

  let upstream: Response;
  try {
    if (isEventStreamRequest) {
      upstream = await fetch(targetUrl, {
        method,
        headers,
        body: hasBody && request.body ? (request.body as BodyInit) : undefined,
        ...(hasBody && request.body ? { duplex: 'half' } : {}),
      } as RequestInit);
    } else {
      const canRetry = method === 'GET' || method === 'HEAD';
      upstream = await fetchBackendWithRetry(targetUrl, {
        method,
        headers,
        body: hasBody && request.body ? (request.body as BodyInit) : undefined,
        ...(hasBody && request.body ? { duplex: 'half' } : {}),
        timeoutMs: opts.timeoutMs ?? 60_000,
        retries: canRetry ? 2 : 0,
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to proxy request to backend';
    return NextResponse.json(
      {
        success: false,
        detail: 'Backend unreachable',
        error: msg,
      },
      { status: 502 },
    );
  }

  const outHeaders = new Headers();
  appendUpstreamSetCookies(upstream, outHeaders);

  if (upstream.status === 204) {
    return new NextResponse(null, { status: 204, headers: outHeaders });
  }

  const responseContentType = upstream.headers.get('content-type') || '';
  if (responseContentType.includes('text/event-stream') && upstream.body) {
    outHeaders.set('Content-Type', 'text/event-stream');
    outHeaders.set('Cache-Control', 'no-cache, no-transform');
    outHeaders.set('Connection', 'keep-alive');
    outHeaders.set('X-Accel-Buffering', 'no');
    return new NextResponse(pipeTolerantStream(upstream.body), {
      status: upstream.status,
      headers: outHeaders,
    });
  }

  for (const name of PASS_THROUGH_RESPONSE_HEADERS) {
    const val = upstream.headers.get(name);
    if (val) outHeaders.set(name, val);
  }

  const bodyBytes = await upstream.arrayBuffer();
  return new NextResponse(bodyBytes, {
    status: upstream.status,
    headers: outHeaders,
  });
}

export function createBackendProxyHandlers(opts: BackendProxyOptions) {
  const handle = (request: NextRequest, context: ProxyContext) => proxyToBackend(request, context, opts);
  return {
    GET: handle,
    POST: handle,
    PUT: handle,
    PATCH: handle,
    DELETE: handle,
    OPTIONS: handle,
  };
}
