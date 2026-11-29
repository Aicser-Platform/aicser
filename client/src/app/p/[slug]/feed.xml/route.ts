import { passThrough } from '@/lib/publicPagesApi';

/** RSS for a public page (the server builds it from the published items). */
export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return passThrough(`${encodeURIComponent(slug)}/feed.xml`, 'application/rss+xml; charset=utf-8');
}
