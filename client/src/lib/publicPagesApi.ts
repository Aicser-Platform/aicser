/** Server-side reads of pages published from apps (server: ee/modules/apps/pages.py). Each request passes on the
 * visitor's address (for the server's rate limits) and cookie (for pages shown to the organization only). */
import { headers } from 'next/headers';
import { getBackendUrlForApi } from '@/utils/backendUrl';

export type PageShape = {
  title: string; intro?: string | null; layout: 'blog' | 'directory' | 'catalog' | 'jobs' | 'events' | 'changelog';
  site: string; access: 'public' | 'organization'; slug: string; search: boolean; page_size: number;
  has: Record<'title' | 'subtitle' | 'body' | 'cover' | 'date' | 'slug', boolean>;
  filters: { name: string; label: string; choices: string[] }[];
  cta?: { label: string; url?: string; form?: string } | null;
  seo: { description?: string; noindex?: boolean }; theme: { accent?: string };
};
export type PageItem = {
  key: string; title: string | null; subtitle?: string | null; date?: string | null; cover?: string | null;
  excerpt?: string | null; badges: { label: string; value: string | number | boolean }[]; updated_at?: string | null;
  body?: string | null; details?: { label: string; value: string | number | boolean; type?: string | null }[];
};
export type PageList = { items: PageItem[]; next: string | null; total: number };

async function forward(): Promise<Record<string, string>> {
  const h = await headers();
  const out: Record<string, string> = { accept: 'application/json' };
  const ip = h.get('x-forwarded-for') || h.get('x-real-ip');
  if (ip) out['x-forwarded-for'] = ip;
  const cookie = h.get('cookie');
  if (cookie) out.cookie = cookie;
  return out;
}

async function get<T>(path: string): Promise<{ data: T | null; status: number }> {
  try {
    const res = await fetch(`${getBackendUrlForApi()}/api/apps/public-pages/${path}`, { headers: await forward(), cache: 'no-store' });
    return { data: res.ok ? ((await res.json()) as T) : null, status: res.status };
  } catch {
    return { data: null, status: 502 };
  }
}

const enc = encodeURIComponent;
export const fetchPage = (slug: string, count = true) => get<PageShape>(`${enc(slug)}${count ? '' : '?count=false'}`);
export const fetchItems = (slug: string, query: { q?: string; cursor?: string; filters?: Record<string, string> }) => {
  const p = new URLSearchParams();
  if (query.q) p.set('q', query.q);
  if (query.cursor) p.set('cursor', query.cursor);
  for (const [k, v] of Object.entries(query.filters ?? {})) if (v) p.set(`f.${k}`, v);
  return get<PageList>(`${enc(slug)}/items${p.size ? `?${p}` : ''}`);
};
export const fetchItem = (slug: string, key: string, count = true) =>
  get<PageItem>(`${enc(slug)}/items/${enc(key)}${count ? '' : '?count=false'}`);

export async function passThrough(path: string, type: string): Promise<Response> {
  const res = await fetch(`${getBackendUrlForApi()}/api/apps/public-pages/${path}`, { headers: await forward(), cache: 'no-store' });
  if (!res.ok) return new Response('Not found', { status: 404 });
  return new Response(await res.text(), { headers: { 'content-type': type, 'cache-control': 'public, max-age=300' } });
}

/** The visitor's language among Aicser's, for the page's own words (buttons, search, paging). */
const LOCALES = ['en', 'km', 'es', 'fr', 'de', 'id', 'vi', 'th', 'ja', 'zh'];
export async function pageWords(): Promise<Record<string, string>> {
  const h = await headers();
  const wanted = (h.get('accept-language') || 'en').split(',').map((x) => x.split(';')[0].trim().slice(0, 2).toLowerCase());
  const locale = wanted.find((l) => LOCALES.includes(l)) || 'en';
  const messages = (await import(`@/messages/${locale}.json`)).default as { public_page?: Record<string, string> };
  const en = (await import('@/messages/en.json')).default as { public_page?: Record<string, string> };
  return { ...(en.public_page ?? {}), ...(messages.public_page ?? {}) };
}

export const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
