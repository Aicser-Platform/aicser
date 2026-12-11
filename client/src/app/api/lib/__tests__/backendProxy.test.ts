import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.fn();

vi.mock('@/utils/backendUrl', () => ({
  getBackendUrlForProxy: () => 'http://backend:8000',
}));

import { createBackendProxyHandlers } from '../backendProxy';

describe('backendProxy', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('forwards method, auth headers, query string, and binary/JSON responses untouched', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'set-cookie': 'auth_token=abc; Path=/; HttpOnly',
        },
      }),
    );

    const { GET } = createBackendProxyHandlers({ upstreamPrefix: '/api/alerts' });
    const req = new NextRequest('http://localhost:3000/api/alerts/rules/123?active=true', {
      headers: {
        cookie: 'auth_token=tok1',
        'x-organization-id': 'org-9',
      },
    });
    const res = await GET(req, { params: Promise.resolve({ path: ['rules', '123'] }) });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('set-cookie')).toContain('auth_token=abc');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [targetUrl, init] = fetchMock.mock.calls[0];
    expect(targetUrl).toBe('http://backend:8000/api/alerts/rules/123?active=true');
    const sentHeaders = init.headers as Headers;
    expect(sentHeaders.get('authorization')).toBe('Bearer tok1');
    expect(sentHeaders.get('x-organization-id')).toBe('org-9');
  });

  it('supports validatePath guard and trailingSlashWhenEmpty', async () => {
    const { GET } = createBackendProxyHandlers({
      upstreamPrefix: '/api/dashboards',
      trailingSlashWhenEmpty: true,
      validatePath: (p) => (p === 'undefined' ? NextResponse.json({ detail: 'bad id' }, { status: 400 }) : null),
    });

    const bad = await GET(new NextRequest('http://localhost:3000/api/dashboards/undefined'), {
      params: { path: ['undefined'] },
    });
    expect(bad.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }));
    const root = await GET(new NextRequest('http://localhost:3000/api/dashboards?limit=5'));
    expect(root.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe('http://backend:8000/api/dashboards/?limit=5');
  });

  it('pipes SSE streams without buffering', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(new TextEncoder().encode('data: {"ok":true}\n\n'));
        ctrl.close();
      },
    });
    fetchMock.mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
    );

    const { GET } = createBackendProxyHandlers({ upstreamPrefix: '/api/sync' });
    const res = await GET(new NextRequest('http://localhost:3000/api/sync/jobs/1/events'), {
      params: Promise.resolve({ path: ['jobs', '1', 'events'] }),
    });
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(await res.text()).toBe('data: {"ok":true}\n\n');
  });
});
