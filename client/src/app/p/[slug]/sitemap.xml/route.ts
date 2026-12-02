import { passThrough } from '@/lib/publicPagesApi';

/** Every published item's address, for search engines. */
export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return passThrough(`${encodeURIComponent(slug)}/sitemap.xml`, 'application/xml; charset=utf-8');
}
