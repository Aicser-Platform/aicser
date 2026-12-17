import React from 'react';
import type { Metadata } from 'next';
import { StorefrontMiniApp } from '@/components/storefront/StorefrontMiniApp';
import { fetchStorefrontInfo, storefrontPageOrigin } from '@/lib/publicStorefrontApi';

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const info = await fetchStorefrontInfo(code);
  if (!info) {
    return { title: 'Store not found', robots: { index: false, follow: false } };
  }
  const seo = info.seo;
  const origin = await storefrontPageOrigin();
  const canonical = seo?.canonical_path ? `${origin}${seo.canonical_path}` : `${origin}/store/${encodeURIComponent(code)}`;
  const title = seo?.title || info.name;
  const description = seo?.description || `Shop at ${info.name}`;
  return {
    title,
    description,
    alternates: { canonical },
    robots: seo?.noindex ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: {
      title,
      description,
      url: canonical,
      type: 'website',
      ...(info.brand?.logo_url ? { images: [{ url: `${origin}${info.brand.logo_url}` }] } : {}),
    },
  };
}

/** Layer 2 web storefront — shareable link for ads and SEO (same UX as `/tg/s/{code}`). */
export default async function WebStorefrontPage({ params }: Props) {
  const { code } = await params;
  return <StorefrontMiniApp code={code} />;
}