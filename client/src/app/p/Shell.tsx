/** The frame of a published page: the organization's name, the page's button, and a footer with the feed. */
import type { CSSProperties, ReactNode } from 'react';
import Link from 'next/link';
import type { PageShape } from '@/lib/publicPagesApi';
import { CtaLink } from './CtaLink';
import './public-page.css';

export function ctaHref(page: PageShape): string | null {
  if (!page.cta) return null;
  return page.cta.url || (page.cta.form ? `/f/${encodeURIComponent(page.cta.form)}` : null);
}

export function Shell({ page, words, children }: { page: PageShape; words: Record<string, string>; children: ReactNode }) {
  const style = page.theme?.accent ? ({ '--pp-accent': page.theme.accent } as CSSProperties) : undefined;
  const href = ctaHref(page);
  return (
    <div className="pp" style={style}>
      <header className="pp-top">
        <div className="pp-wrap">
          <Link href={`/p/${page.slug}`} className="pp-site">{page.site}</Link>
          {href && page.cta ? <CtaLink slug={page.slug} href={href} label={page.cta.label} /> : null}
        </div>
      </header>
      <main>{children}</main>
      <footer className="pp-foot">
        <div className="pp-wrap">
          <span>© {new Date().getFullYear()} {page.site}</span>
          <span style={{ display: 'flex', gap: 16 }}>
            {page.access === 'public' ? <a href={`/p/${page.slug}/feed.xml`}>{words.rss}</a> : null}
            <a href="https://aicser.com" rel="noopener">{words.made_with}</a>
          </span>
        </div>
      </footer>
    </div>
  );
}

export function formatDate(value: string | null | undefined, withTime = false): string {
  if (!value) return '';
  const d = new Date(value.length <= 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric',
    ...(withTime && value.length > 10 ? { hour: 'numeric', minute: '2-digit' } : {}) });
}
