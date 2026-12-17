import type { PageSetup } from './model';
import { appLocale } from '@/lib/i18n/appLocale';
// Header, footer and page numbers of a Docs document: one line at the top and bottom of every page, each with
// up to three slots (left, centre, right) like Word's header tab stops. Shared by the editor's pages and .docx.

export type SlotAlign = 'left' | 'center' | 'right';
export type PageElementField = 'header' | 'footer';
export const SLOTS: readonly SlotAlign[] = ['left', 'center', 'right'];

/** One piece of a band: plain text, a picture, or the page number (drawn per page, a field in Word). */
export type BandItem =
  | { kind: 'text'; text: string }
  | { kind: 'image'; src: string }
  | { kind: 'number'; style: 'number' | 'pageOf' };
export type Band = Record<SlotAlign, BandItem[]>;

const emptyBand = (): Band => ({ left: [], center: [], right: [] });

/** Today, as a header or footer shows it. */
export function pageDate(now = new Date()): string {
  return now.toLocaleDateString(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The date sits opposite the text, so a left header keeps the date on the right. */
function placeDate(band: Band, align: SlotAlign | undefined, text: string) {
  const slot: SlotAlign = (align ?? 'left') === 'right' ? 'left' : 'right';
  band[slot].push({ kind: 'text', text });
}

/** The header and footer bands of a page setup; null when the band is empty. */
export function pageBands(page: PageSetup): { header: Band | null; footer: Band | null } {
  const header = emptyBand();
  const footer = emptyBand();
  const headerText = page.header?.trim();
  const footerText = page.footer?.trim();
  if (page.headerImage) header.left.unshift({ kind: 'image', src: page.headerImage });
  if (headerText) header[page.headerAlign ?? 'left'].push({ kind: 'text', text: headerText });
  if (page.headerDate) placeDate(header, page.headerAlign, pageDate());
  if (page.footerImage) footer.left.unshift({ kind: 'image', src: page.footerImage });
  if (footerText) footer[page.footerAlign ?? 'left'].push({ kind: 'text', text: footerText });
  if (page.footerDate) placeDate(footer, page.footerAlign, pageDate());
  const numbers = page.pageNumbers ?? 'none';
  if (numbers !== 'none') {
    const band = numbers === 'header' ? header : footer;
    band[page.pageNumberAlign ?? 'right'].push({ kind: 'number', style: page.pageNumberStyle ?? 'number' });
  }
  const used = (band: Band) => SLOTS.some((slot) => band[slot].length > 0);
  return { header: used(header) ? header : null, footer: used(footer) ? footer : null };
}

/** The text of a page number: "3" or "Page 3 of 7". */
export function pageNumberText(style: 'number' | 'pageOf', page: number, pages: number): string {
  return style === 'pageOf' ? `Page ${page} of ${pages}` : String(page);
}

/** Whether a page (0-based) shows the bands. */
export const showsBands = (page: PageSetup, index: number) => !(page.differentFirstPage && index === 0);

/** True when the setup has any page element at all. */
export function hasPageElements(page: PageSetup): boolean {
  const { header, footer } = pageBands(page);
  return header !== null || footer !== null;
}
