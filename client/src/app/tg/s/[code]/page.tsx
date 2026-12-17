import React from 'react';
import type { Metadata } from 'next';
import { StorefrontMiniApp } from '@/components/storefront/StorefrontMiniApp';
import { fetchStorefrontInfo, storefrontPageOrigin } from '@/lib/publicStorefrontApi';

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const info = await fetchStorefrontInfo(code);
  if (!info) return { title: 'Store', robots: { index: false, follow: false } };
  const origin = await storefrontPageOrigin();
  const webPath = info.seo?.canonical_path || `/store/${encodeURIComponent(code)}`;
  const canonical = `${origin}${webPath}`;
  const title = info.seo?.title || info.name;
  const description = info.seo?.description || `Shop at ${info.name}`;
  return {
    title,
    description,
    alternates: { canonical },
    robots: { index: false, follow: true },
    openGraph: { title, description, url: canonical, type: 'website' },
  };
}

export default async function TelegramStorefrontPage({ params }: Props) {
  const { code } = await params;
  return <StorefrontMiniApp code={code} />;
}
