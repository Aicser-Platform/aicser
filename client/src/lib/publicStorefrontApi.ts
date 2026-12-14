/** Server-side reads of public shop storefronts (Layer 2 — `/s/{code}` and SEO). */
import { headers } from 'next/headers';
import { getBackendUrlForApi } from '@/utils/backendUrl';

export type PublicStorefrontSeo = {
  title: string;
  description: string;
  canonical_path: string;
  noindex?: boolean;
};

export type PublicStorefrontInfo = {
  code: string;
  name: string;
  total_products: number;
  seo?: PublicStorefrontSeo | null;
  brand?: { logo_url?: string | null } | null;
};

async function forward(): Promise<Record<string, string>> {
  const h = await headers();
  const out: Record<string, string> = { accept: 'application/json' };
  const ip = h.get('x-forwarded-for') || h.get('x-real-ip');
  if (ip) out['x-forwarded-for'] = ip;
  return out;
}

export async function fetchStorefrontInfo(code: string): Promise<PublicStorefrontInfo | null> {
  try {
    const res = await fetch(`${getBackendUrlForApi()}/api/apps/public-shop/${encodeURIComponent(code)}`, {
      headers: await forward(),
      next: { revalidate: 120 },
    });
    return res.ok ? ((await res.json()) as PublicStorefrontInfo) : null;
  } catch {
    return null;
  }
}

export async function storefrontPageOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host') || h.get('host');
  const proto = h.get('x-forwarded-proto') || 'https';
  if (host) return `${proto}://${host}`;
  return process.env.NEXT_PUBLIC_APP_URL || 'https://app.aicser.com';
}