/** A page published from an app: its items in the author's layout, with search, filters and paging. Rendered on the
 * server, so it is fast, works without scripts and is read by search engines. */
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import '../public-page.css';
import { fetchItems, fetchPage, fill, pageWords, type PageItem, type PageShape } from '@/lib/publicPagesApi';
import { Shell, formatDate } from '../Shell';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || '';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { data: page } = await fetchPage(slug, false);
  if (!page) return { title: { absolute: 'Not found' }, robots: { index: false } };
  const description = page.seo?.description || page.intro || undefined;
  return {
    title: { absolute: `${page.title} · ${page.site}` }, description,
    robots: page.access !== 'public' || page.seo?.noindex ? { index: false, follow: false } : undefined,
    alternates: page.access === 'public' ? { types: { 'application/rss+xml': `/p/${slug}/feed.xml` } } : undefined,
    openGraph: { title: page.title, description, siteName: page.site, type: 'website' },
  };
}

function Card({ page, item }: { page: PageShape; item: PageItem }) {
  const href = `/p/${page.slug}/${encodeURIComponent(item.key)}`;
  const badges = item.badges.map((b) => <span key={b.label} className="pp-badge">{b.value === true ? b.label : String(b.value)}</span>);
  const date = item.date ? <time dateTime={item.date}>{formatDate(item.date, page.layout === 'events')}</time> : null;
  if (page.layout === 'jobs') {
    return (
      <Link href={href} className="pp-row">
        <div className="pp-grow">
          <h2>{item.title}</h2>
          <div className="pp-meta">{item.subtitle ? <span>{item.subtitle}</span> : null}{badges}</div>
        </div>
        <span aria-hidden>→</span>
      </Link>
    );
  }
  if (page.layout === 'events') {
    const d = item.date ? new Date(item.date.length <= 10 ? `${item.date}T00:00:00` : item.date) : null;
    return (
      <Link href={href} className="pp-row">
        {d && !Number.isNaN(d.getTime()) ? (
          <div className="pp-when"><span>{d.toLocaleDateString(undefined, { month: 'short' })}</span><b>{d.getDate()}</b></div>
        ) : null}
        <div className="pp-grow">
          <h2>{item.title}</h2>
          <div className="pp-meta">{date}{item.subtitle ? <span>{item.subtitle}</span> : null}{badges}</div>
          {item.excerpt ? <p className="pp-excerpt">{item.excerpt}</p> : null}
        </div>
      </Link>
    );
  }
  if (page.layout === 'changelog') {
    return (
      <article>
        <div className="pp-meta">{date}{badges}</div>
        <h2 style={{ margin: '4px 0' }}><Link href={href}>{item.title}</Link></h2>
        {item.excerpt ? <p className="pp-excerpt">{item.excerpt}</p> : null}
      </article>
    );
  }
  return (
    <Link href={href} className="pp-card">
      {/* eslint-disable-next-line @next/next/no-img-element -- covers come from the app or an https link */}
      {item.cover ? <img className="pp-cover" src={item.cover} alt="" loading="lazy" /> : page.has.cover ? <div className="pp-cover pp-cover-empty" aria-hidden>{(item.title ?? '').trim().slice(0, 1).toUpperCase()}</div> : null}
      <div className="pp-meta">{date}{badges}</div>
      <h2>{item.title}</h2>
      {item.subtitle && page.layout !== 'blog' ? <p className="pp-excerpt">{item.subtitle}</p> : null}
      {page.layout === 'blog' && (item.subtitle || item.excerpt) ? <p className="pp-excerpt">{item.subtitle || item.excerpt}</p> : null}
    </Link>
  );
}

export default async function PublishedPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const sp = await searchParams;
  const [{ data: page, status }, words] = await Promise.all([fetchPage(slug), pageWords()]);
  if (!page) {
    if (status === 401) return <div className="pp"><p className="pp-empty">{words.sign_in}</p></div>;
    notFound();
  }
  const q = one(sp.q);
  const filters = Object.fromEntries(page.filters.map((f) => [f.name, one(sp[f.name])]));
  const { data: list } = await fetchItems(slug, { q, cursor: one(sp.after), filters });
  const items = list?.items ?? [];
  const link = (patch: Record<string, string>) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    return `/p/${slug}${p.size ? `?${p}` : ''}`;
  };
  const grid = page.layout === 'blog' ? 'pp-grid' : page.layout === 'directory' || page.layout === 'catalog' ? 'pp-grid small' : '';
  const body = items.map((it) => <Card key={it.key} page={page} item={it} />);
  return (
    <Shell page={page} words={words}>
      <div className="pp-wrap">
        <section className="pp-hero">
          <h1>{page.title}</h1>
          {page.intro ? <p>{page.intro}</p> : null}
        </section>
        {page.search || page.filters.length ? (
          <div className="pp-tools">
            {page.search ? (
              <form className="pp-search" action={`/p/${slug}`} role="search">
                <input aria-label={words.search} name="q" defaultValue={q} placeholder={words.search} type="search" />
                {Object.entries(filters).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
              </form>
            ) : null}
            {page.filters.map((f) => (
              <nav key={f.name} className="pp-chips" aria-label={f.label}>
                <Link className="pp-chip" aria-current={!filters[f.name]} href={link({ [f.name]: '', after: '' })}>{words.all}</Link>
                {f.choices.map((c) => (
                  <Link key={c} className="pp-chip" aria-current={filters[f.name] === c} href={link({ [f.name]: c, after: '' })}>{c}</Link>
                ))}
              </nav>
            ))}
          </div>
        ) : null}
        {!items.length ? <p className="pp-empty">{q || Object.values(filters).some(Boolean) ? fill(words.no_match, { q }) : words.nothing_yet}</p>
          : grid ? <div className={grid}>{body}</div>
            : page.layout === 'changelog' ? <div className="pp-timeline">{body}</div> : <div className="pp-rows">{body}</div>}
        {list?.next ? <div className="pp-more"><Link className="pp-btn ghost" href={link({ after: list.next })}>{words.more}</Link></div> : null}
      </div>
    </Shell>
  );
}
