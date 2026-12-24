'use client';

import { usePathname } from 'next/navigation';

/** Pages that aren't the app itself (sign-in, shared links, embeds, forms…): no app frame while they start. */
const NOT_THE_APP = /^\/(login|logout|signup|try|reset-password|verify|discover|embed|embedded|s|o|f|p|remote|tg|office|invite|status|offline|shared|report-view|health|keep-workspace|demo|legal|render)(\/|$|-)/;

// Its own styles: this is in the first HTML, before any stylesheet or language file has arrived.
const CSS = `
.boot{position:fixed;inset:0;display:flex}
.boot i{display:block;border-radius:6px;background:rgba(128,134,148,.16)}
.boot-rail{width:47px;border-right:1px solid rgba(128,134,148,.22);display:flex;flex-direction:column;align-items:center;gap:14px;padding-top:15px}
.boot-rail i{width:22px;height:22px}
.boot-main{flex:1;min-width:0}
.boot-top{height:51px;border-bottom:1px solid rgba(128,134,148,.22);display:flex;align-items:center;padding:0 20px}
.boot-top i{width:200px;height:14px}
.boot-body{padding:24px;display:flex;flex-direction:column;gap:10px;animation:boot-pulse 1.4s ease-in-out infinite}
@keyframes boot-pulse{50%{opacity:.55}}
@media (max-width:991.98px){.boot-rail{display:none}}
@media (prefers-reduced-motion:reduce){.boot-body{animation:none}}
`;

/** The app's frame (rail, header, page shape) from the first paint until the app takes over: never a blank page or
 * bare text. Needs no translations, so the language file can still be on its way. */
export function BootSkeleton() {
  const pathname = usePathname() || '/';
  if (NOT_THE_APP.test(pathname)) return null;
  return (
    <div className="boot" aria-busy="true" aria-hidden="true">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="boot-rail">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} />)}</div>
      <div className="boot-main">
        <div className="boot-top"><i /></div>
        <div className="boot-body">
          <i style={{ width: 220, height: 26 }} />
          <i style={{ width: 'min(420px,70%)', height: 14 }} />
          {[0, 1, 2, 3, 4, 5].map((n) => <i key={n} style={{ height: 34, marginTop: n ? 0 : 14 }} />)}
        </div>
      </div>
    </div>
  );
}
