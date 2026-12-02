'use client';

import { pageBands, pageNumberText, showsBands, SLOTS, type Band } from '@/lib/docs/pageElements';
import type { PageSetup } from '@/lib/docs/model';
import { cn } from '@/lib/ui/utils';

/**
 * The sheets of paper behind the document's one editor, with the header and footer drawn in each sheet's top and
 * bottom margin (page numbers per sheet). Decoration only: the text stays in the editor laid over them.
 */
export function PageSheets({
  page,
  pages,
  stride,
  pageHeight,
  box,
  editing,
}: Readonly<{
  page: PageSetup;
  pages: number;
  stride: number;
  pageHeight: number;
  box: { top: number; right: number; bottom: number; left: number };
  /** The band being typed in. That page does not also paint it, or the words show twice. */
  editing?: { field: 'header' | 'footer'; page: number } | null;
}>) {
  const { header, footer } = pageBands(page);
  return (
    <>
      {Array.from({ length: pages }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          data-testid="doc-sheet"
          className="absolute inset-x-0 bg-white shadow-md"
          style={{ top: i * stride, height: pageHeight }}
        >
          {showsBands(page, i) && header && !(editing?.field === 'header' && editing.page === i) ? (
            <BandRow band={header} index={i} pages={pages} box={box} edge="header" page={page} />
          ) : null}
          {showsBands(page, i) && footer && !(editing?.field === 'footer' && editing.page === i) ? (
            <BandRow band={footer} index={i} pages={pages} box={box} edge="footer" page={page} />
          ) : null}
        </div>
      ))}
    </>
  );
}

function BandRow({
  band,
  index,
  pages,
  box,
  edge,
  page,
}: Readonly<{
  band: Band;
  index: number;
  pages: number;
  box: { top: number; right: number; bottom: number; left: number };
  edge: 'header' | 'footer';
  page: PageSetup;
}>) {
  const font = edge === 'header' ? page.headerFont : page.footerFont;
  const size = edge === 'header' ? page.headerSize : page.footerSize;
  return (
    <div
      data-testid="doc-band"
      className={cn('absolute inset-x-0 grid grid-cols-1 items-center text-neutral-600', edge === 'header' ? 'top-0' : 'bottom-0')}
      style={{
        height: edge === 'header' ? box.top : box.bottom,
        paddingLeft: box.left,
        paddingRight: box.right,
        fontFamily: font,
        fontSize: `${size ?? 10}pt`,
      }}
    >
      {/* The three slots share one cell (as Word's tab stops share a line): a long left text may run under the
          centre, as it would in Word. */}
      {SLOTS.filter((slot) => band[slot].length > 0).map((slot) => (
        <span
          key={slot}
          className={cn(
            'col-start-1 row-start-1 flex min-w-0 items-center gap-2 overflow-hidden whitespace-pre-line',
            slot === 'center' && 'justify-center',
            slot === 'right' && 'justify-end'
          )}
        >
          {band[slot].map((item, i) =>
            item.kind === 'image' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={item.src} alt="" className="max-h-[70%] max-w-28 object-contain" />
            ) : (
              <span key={i}>{item.kind === 'text' ? item.text : pageNumberText(item.style, index + 1, pages)}</span>
            )
          )}
        </span>
      ))}
    </div>
  );
}
