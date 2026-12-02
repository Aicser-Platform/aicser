/** One item of a published page: its cover, text (Markdown, never HTML), details and the page's button, with
 * structured data so search engines show it as an article, a job or an event. */
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { fetchItem, fetchPage, pageWords, type PageItem, type PageShape } from '@/lib/publicPagesApi';
import { CtaLink } from '../../CtaLink';
import { Shell, ctaHref, formatDate } from '../../Shell';

type Props = { params: Promise<{ slug: string; key: string }> };

const site = () => (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, key } = await params;
  const [{ data: page }, { data: item }] = await Promise.all([fetchPage(slug, false), fetchItem(slug, key, false)]);
  if (!page || !item) return { title: { absolute: 'Not found' }, robots: { index: false } };
  const description = item.excerpt || item.subtitle || page.seo?.description || undefined;
  const image = item.cover ? (item.cover.startsWith('http') ? item.cover : `${site()}${item.cover}`) : undefined;
  return {
    title: { absolute: `${item.title} · ${page.site}` }, description,
    robots: page.access !== 'public' || page.seo?.noindex ? { index: false, follow: false } : undefined,
    alternates: { canonical: `${site()}/p/${slug}/${encodeURIComponent(item.key)}` },
    openGraph: { title: item.title ?? undefined, description, siteName: page.site, type: page.layout === 'blog' ? 'article' : 'website',
      images: image ? [{ url: image }] : undefined, publishedTime: page.layout === 'blog' ? item.date ?? undefined : undefined },
    twitter: { card: image ? 'summary_large_image' : 'summary', title: item.title ?? undefined, description },
  };
}

/** schema.org for the layout: BlogPosting, JobPosting or Event. */
function structured(page: PageShape, item: PageItem, url: string): Record<string, unknown> | null {
  const base = { '@context': 'https://schema.org', url, name: item.title, description: item.excerpt || item.subtitle || undefined };
  if (page.layout === 'blog' || page.layout === 'changelog') {
    return { ...base, '@type': 'BlogPosting', headline: item.title, datePublished: item.date || undefined,
      dateModified: item.updated_at || undefined, publisher: { '@type': 'Organization', name: page.site } };
  }
  if (page.layout === 'jobs') {
    return { ...base, '@type': 'JobPosting', title: item.title, description: item.body || item.excerpt || item.title,
      datePosted: item.date || undefined, hiringOrganization: { '@type': 'Organization', name: page.site },
      jobLocation: item.subtitle ? { '@type': 'Place', address: item.subtitle } : undefined };
  }
  if (page.layout === 'events') {
    return { ...base, '@type': 'Event', startDate: item.date || undefined, location: item.subtitle ? { '@type': 'Place', name: item.subtitle } : undefined,
      organizer: { '@type': 'Organization', name: page.site } };
  }
  return null;
}

function show(v: string | number | boolean, type: string | null | undefined, words: Record<string, string>) {
  if (typeof v === 'boolean') return v ? words.yes : words.no;
  if (type === 'url' && typeof v === 'string' && /^https:\/\//.test(v)) {
    return <a href={v} rel="noopener noreferrer nofollow" target="_blank">{v.replace(/^https:\/\//, '')}</a>;
  }
  if ((type === 'date' || type === 'datetime') && typeof v === 'string') return formatDate(v, type === 'datetime');
  if (type === 'money' && typeof v === 'number') return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return String(v);
}

export default async function PublishedItem({ params }: Props) {
  const { slug, key } = await params;
  const [{ data: page }, { data: item }, words] = await Promise.all([fetchPage(slug, false), fetchItem(slug, key), pageWords()]);
  if (!page || !item) notFound();
  const url = `${site()}/p/${slug}/${encodeURIComponent(item.key)}`;
  const ld = structured(page, item, url);
  const href = ctaHref(page);
  return (
    <Shell page={page} words={words}>
      <article className="pp-wrap pp-narrow pp-article">
        <Link href={`/p/${slug}`} className="pp-back">← {page.title}</Link>
        <h1>{item.title}</h1>
        <div className="pp-meta">
          {item.date ? <time dateTime={item.date}>{formatDate(item.date, page.layout === 'events')}</time> : null}
          {item.subtitle ? <span>{item.subtitle}</span> : null}
          {item.badges.map((b) => <span key={b.label} className="pp-badge">{b.value === true ? b.label : String(b.value)}</span>)}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- covers come from the app or an https link */}
        {item.cover ? <img className="pp-cover" src={item.cover} alt="" /> : null}
        {item.details?.length ? (
          <dl className="pp-details">
            {item.details.map((d) => (
              <div key={d.label} style={{ display: 'contents' }}><dt>{d.label}</dt><dd>{show(d.value, d.type, words)}</dd></div>
            ))}
          </dl>
        ) : null}
        {item.body ? (
          <div className="pp-body">
            {/* Markdown only: raw HTML in the text is shown as text, never run. */}
            <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml
              components={{ a: ({ href: to, children }) => <a href={to} rel="noopener noreferrer nofollow ugc">{children}</a> }}>
              {item.body}
            </ReactMarkdown>
          </div>
        ) : null}
        {href && page.cta ? <div style={{ marginTop: 32 }}><CtaLink slug={slug} href={href} label={page.cta.label} /></div> : null}
      </article>
      {ld ? (
        <script type="application/ld+json"
          // JSON for search engines; "<" is escaped so the text can't close the tag.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
      ) : null}
    </Shell>
  );
}
