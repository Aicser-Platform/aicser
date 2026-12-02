'use client';

/** The page's button: counts the click (no visitor details) and goes where the author pointed it. */
export function CtaLink({ slug, href, label, ghost }: { slug: string; href: string; label: string; ghost?: boolean }) {
  const count = () => {
    try {
      navigator.sendBeacon?.(`/api/apps/public-pages/${encodeURIComponent(slug)}/event`,
        new Blob([JSON.stringify({ kind: 'click' })], { type: 'application/json' }));
    } catch {
      /* counting never stands in the way */
    }
  };
  const outside = /^https?:/i.test(href);
  return (
    <a className={`pp-btn${ghost ? ' ghost' : ''}`} href={href} onClick={count}
      {...(outside ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{label}</a>
  );
}
