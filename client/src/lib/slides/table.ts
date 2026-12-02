import type { SlideElement } from './model';

/** A table on a slide keeps its cells in its text (rows on lines, cells apart by tabs), so find, fields, the Agent and
 * copying to a sheet all work on it as on any text. */
export function cellsOf(el: Pick<SlideElement, 'text'>): string[][] {
  const rows = el.text.split('\n').map((r) => r.split('\t'));
  const width = Math.max(1, ...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array<string>(width - r.length).fill('')]);
}

export const cellsText = (cells: string[][]): string => cells.map((r) => r.map((c) => c.replace(/[\t\n]+/g, ' ')).join('\t')).join('\n');

/** A pasted range put in at a cell; the table grows to hold it. */
export function pasteCells(cells: string[][], row: number, column: number, text: string, most = { rows: 30, columns: 12 }): string[][] {
  const pasted = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((r) => r.split('\t'));
  const rows = Math.min(most.rows, Math.max(cells.length, row + pasted.length));
  const columns = Math.min(most.columns, Math.max(cells[0]?.length ?? 1, column + Math.max(...pasted.map((r) => r.length))));
  return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => pasted[r - row]?.[c - column] ?? cells[r]?.[c] ?? ''));
}
