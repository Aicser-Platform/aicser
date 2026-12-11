'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import 'katex/dist/katex.min.css';
import { cellLatex, latexHtml } from '@/lib/office/math';
import { cellBox } from './sheetMathLayout';

interface MathModel {
  getSelectedSheet(): number;
  getSelectedView(): { sheet: number; row: number; column: number; top_row: number; left_column: number };
  getCellContent(sheet: number, row: number, column: number): string;
  getRowHeight(sheet: number, row: number): number;
  getColumnWidth(sheet: number, column: number): number;
  getFrozenRowsCount(sheet: number): number;
  getFrozenColumnsCount(sheet: number): number;
}

interface Painted {
  key: string;
  html: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const ROW_WINDOW = 60;
const COL_WINDOW = 24;

/**
 * Every visible cell whose value is `$...$` or `$$...$$`, drawn with KaTeX over the grid.
 * IronCalc paints cells on a canvas; these sit on the same coordinates. The cell being typed
 * stays clear so the formula bar and the caret show the source.
 */
export function SheetMath({ model }: Readonly<{ model: MathModel | null }>) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [painted, setPainted] = useState<Painted[]>([]);

  useEffect(() => {
    const tick = () => {
      const container = document.querySelector('.wb-grid .ic-worksheet-sheet-container');
      if (!model || !(container instanceof HTMLElement)) {
        setHost(null);
        setPainted([]);
        return;
      }
      // The in-cell editor only: the formula bar's editor is never marked hidden.
      const editing = !!document.querySelector('.wb-grid .ic-worksheet-editor-wrapper .ic-editor-container:not(.ic-editor-container--hidden)');
      let next: Painted[] = [];
      try {
        const sheet = model.getSelectedSheet();
        const view = model.getSelectedView();
        const frozenRows = model.getFrozenRowsCount(sheet);
        const frozenCols = model.getFrozenColumnsCount(sheet);
        const rows = indexes(frozenRows, view.top_row, ROW_WINDOW);
        const cols = indexes(frozenCols, view.left_column, COL_WINDOW);
        const width = container.clientWidth;
        const height = container.clientHeight;
        for (const row of rows) {
          for (const column of cols) {
            if (editing && row === view.row && column === view.column) continue;
            const parsed = cellLatex(model.getCellContent(sheet, row, column));
            if (!parsed) continue;
            const box = cellBox(row, column, { frozenRows, frozenCols, topRow: view.top_row, leftColumn: view.left_column }, (r) => model.getRowHeight(sheet, r), (c) => model.getColumnWidth(sheet, c));
            if (!box || box.x + box.w < 0 || box.y + box.h < 0 || box.x > width || box.y > height) continue;
            next.push({ key: `${row}:${column}`, html: latexHtml(parsed.latex, parsed.display), ...box });
          }
        }
      } catch {
        next = [];
      }
      setHost(container);
      setPainted(next);
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [model]);

  if (!host || painted.length === 0) return null;
  return createPortal(
    <>
      {painted.map((cell) => (
        <div
          key={cell.key}
          className="sheet-math"
          // Inside the cell's grid lines, so the grid stays whole around an equation.
          style={{ left: cell.x + 1, top: cell.y + 1, width: Math.max(0, cell.w - 2), height: Math.max(0, cell.h - 2) }}
          dangerouslySetInnerHTML={{ __html: cell.html }}
        />
      ))}
    </>
    ,
    host
  );
}

function indexes(frozen: number, origin: number, span: number): number[] {
  const out: number[] = [];
  for (let i = 1; i <= frozen; i += 1) out.push(i);
  const start = Math.max(origin, frozen + 1);
  for (let i = start; i < start + span; i += 1) out.push(i);
  return out;
}
