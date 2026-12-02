import { pageMarginsMm, type PageSetup } from './model';
import { pageBands, type Band } from './pageElements';

const PAPER: Record<PageSetup['size'], string> = {
  a4: 'A4',
  a3: 'A3',
  a5: 'A5',
  letter: 'letter',
  legal: 'legal',
  tabloid: 'tabloid',
};

/**
 * Print / save as PDF from a copy of the document, not the app around it. The on-screen pages are one
 * editor with pixel gaps; those gaps become real page breaks, and the header and footer repeat.
 */
export function printDocument(page: PageSetup): void {
  const source = document.querySelector('.doc-content');
  if (!(source instanceof HTMLElement)) return;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  // A zero-size frame prints blank. Lay the paper out off-screen, then print in this same click.
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0';
  document.body.append(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write('<!DOCTYPE html><html><head><title></title></head><body></body></html>');
  doc.close();
  document.querySelectorAll('link[rel="stylesheet"], style').forEach((node) => {
    doc.head.append(node.cloneNode(true));
  });
  const style = doc.createElement('style');
  const paper = PAPER[page.size] ?? 'A4';
  const sides = pageMarginsMm(page);
  const gutter = page.gutter ?? 0;
  const mirror = page.mirrorMargins === true;
  const rightPageLeft = sides.left + gutter;
  const leftPageLeft = mirror ? sides.right : sides.left;
  const leftPageRight = mirror ? sides.left + gutter : sides.right;
  style.textContent = `
    @page { size: ${paper} ${page.orientation}; margin: ${sides.top}mm ${sides.right}mm ${sides.bottom}mm ${rightPageLeft}mm; }
    @page :left { margin-left: ${leftPageLeft}mm; margin-right: ${leftPageRight}mm; }
    html, body { margin: 0; background: #fff; color: #111; }
    .doc-content { color: #111 !important; background: transparent !important; }
    .doc-page-gap, .doc-page-break {
      break-after: page;
      page-break-after: always;
      height: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      color: transparent !important;
      overflow: hidden;
    }
    .print-frame { width: 100%; border-collapse: collapse; }
    .print-band { display: flex; justify-content: space-between; gap: 12px; font: 10pt sans-serif; color: #444; white-space: pre-line; }
    .print-num::after { content: counter(page); }
  `;
  doc.head.append(style);

  const clone = source.cloneNode(true) as HTMLElement;
  clone.removeAttribute('contenteditable');
  clone.querySelectorAll('.doc-slash, [data-print-hide], .ProseMirror-gapcursor').forEach((node) => node.remove());
  const { header, footer } = pageBands(page);
  const table = doc.createElement('table');
  table.className = 'print-frame';
  if (header) table.append(bandRow(doc, 'thead', header));
  if (footer) table.append(bandRow(doc, 'tfoot', footer));
  const tbody = doc.createElement('tbody');
  const tr = doc.createElement('tr');
  const td = doc.createElement('td');
  td.append(clone);
  const seals = document.querySelector('.doc-seals');
  if (seals) td.append(seals.cloneNode(true) as HTMLElement);
  tr.append(td);
  tbody.append(tr);
  table.append(tbody);
  doc.body.append(table);

  const cleanup = () => frame.remove();
  win.addEventListener('afterprint', cleanup, { once: true });
  win.focus();
  win.print();
  window.setTimeout(cleanup, 60_000);
}

function bandRow(doc: Document, tag: 'thead' | 'tfoot', band: Band): HTMLElement {
  const row = doc.createElement(tag);
  const tr = doc.createElement('tr');
  const td = doc.createElement('td');
  const line = doc.createElement('div');
  line.className = 'print-band';
  for (const slot of ['left', 'center', 'right'] as const) {
    const cell = doc.createElement('span');
    for (const item of band[slot]) {
      if (item.kind === 'text') cell.append(doc.createTextNode(item.text));
      else if (item.kind === 'image') {
        const img = doc.createElement('img');
        img.src = item.src;
        img.alt = '';
        img.style.cssText = 'max-height:12mm;max-width:40mm;object-fit:contain;vertical-align:middle';
        cell.append(img);
      } else {
        if (item.style === 'pageOf') cell.append(doc.createTextNode('Page '));
        const num = doc.createElement('span');
        num.className = 'print-num';
        cell.append(num);
      }
    }
    line.append(cell);
  }
  td.append(line);
  tr.append(td);
  row.append(tr);
  return row;
}
