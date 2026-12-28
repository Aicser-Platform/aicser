// @vitest-environment node
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

/** The upload goes browser → this Next.js route → the API. What the route drops never arrives, and nothing says so. */
const listen = (server: Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))
  );

let api: Server;
let proxy: Server;
let url = '';
let received: FormData | null = null;

beforeAll(async () => {
  api = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    received = await new Response(Buffer.concat(chunks), {
      headers: { 'content-type': String(req.headers['content-type']) },
    }).formData();
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ success: true }));
  });
  vi.stubEnv('API_TARGET', await listen(api));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const { default: handler } = await import('@/pages/api/[...path]');
  proxy = createServer((req, res) => {
    const next = Object.assign(res, {
      status(code: number) {
        res.statusCode = code;
        return next;
      },
      json(body: unknown) {
        res.end(JSON.stringify(body));
        return next;
      },
      send(body: unknown) {
        res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
        return next;
      },
    });
    void handler(req as never, next as never);
  });
  url = await listen(proxy);
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  proxy?.close();
  api?.close();
});

it('passes on the file and every field of an upload', async () => {
  const form = new FormData();
  form.append('file', new Blob(['BRW_ID\n1\n']), 'T01_BORROWER.csv');
  form.append('name', 'Bank');
  form.append('project_id', 'p-1');
  form.append('header_row', '2');

  const res = await fetch(`${url}/api/data/upload`, { method: 'POST', body: form });
  expect(res.status).toBe(200);
  expect((received?.get('file') as File).name).toBe('T01_BORROWER.csv');
  expect(await (received?.get('file') as File).text()).toBe('BRW_ID\n1\n');
  expect([received?.get('name'), received?.get('project_id'), received?.get('header_row')]).toEqual([
    'Bank',
    'p-1',
    '2',
  ]);
});
