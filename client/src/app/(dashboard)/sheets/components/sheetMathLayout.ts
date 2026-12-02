/** Where a cell sits on IronCalc's visible canvas (column gutter 30px, row gutter 28px). */

const COL_GUTTER = 30;
const ROW_GUTTER = 28;

export interface CellBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function cellBox(
  row: number,
  column: number,
  view: { frozenRows: number; frozenCols: number; topRow: number; leftColumn: number },
  rowHeight: (row: number) => number,
  colWidth: (column: number) => number
): CellBox | null {
  const y = axis(row, view.frozenRows, view.topRow, ROW_GUTTER, rowHeight);
  const x = axis(column, view.frozenCols, view.leftColumn, COL_GUTTER, colWidth);
  if (y == null || x == null) return null;
  const h = rowHeight(row);
  const w = colWidth(column);
  if (h <= 0 || w <= 0) return null;
  return { x, y, w, h };
}

/** Offset of an index along one axis, or null when it is scrolled out of the gap between the frozen pane and the window. */
function axis(index: number, frozen: number, origin: number, gutter: number, size: (i: number) => number): number | null {
  if (index <= frozen) {
    let at = gutter;
    for (let i = 1; i < index; i += 1) at += size(i);
    return at;
  }
  if (index < origin) return null;
  let frozenSize = 0;
  for (let i = 1; i <= frozen; i += 1) frozenSize += size(i);
  let at = gutter + frozenSize;
  for (let i = origin; i < index; i += 1) at += size(i);
  return at;
}
