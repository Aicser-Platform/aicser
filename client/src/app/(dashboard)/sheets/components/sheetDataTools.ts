/** Sort, filter, find and tidy on the cells of a sheet. Everything written goes in as one change, so one undo takes it back. */
export interface DataModel {
  getSelectedView(): { sheet: number; row: number; column: number; range: [number, number, number, number] };
  getCellContent(sheet: number, row: number, column: number): string;
  getFormattedCellValue(sheet: number, row: number, column: number): string;
  pasteCsvText(area: { sheet: number; row: number; column: number; width: number; height: number }, csv: string): void;
  setSelectedCell(row: number, column: number): void;
  setSelectedRange(startRow: number, startColumn: number, endRow: number, endColumn: number): void;
  getRowHeight(sheet: number, row: number): number;
  setRowsHidden(sheet: number, rowStart: number, rowEnd: number, hidden: boolean): void;
}

export interface Region {
  sheet: number;
  row: number;
  column: number;
  rows: number;
  columns: number;
}

const MAX_ROWS = 20_000;
const MAX_COLUMNS = 200;

const filled = (m: DataModel, s: number, r: number, c: number) => r >= 1 && c >= 1 && m.getCellContent(s, r, c) !== '';

/** The selected cells, or, with one cell selected, the block of filled cells around it. */
export function regionAt(m: DataModel): Region {
  const { sheet, row, column, range } = m.getSelectedView();
  const [r1, c1, r2, c2] = range;
  if (r1 !== r2 || c1 !== c2) {
    const top = Math.min(r1, r2);
    const left = Math.min(c1, c2);
    let rows = Math.min(MAX_ROWS, Math.abs(r2 - r1) + 1);
    const columns = Math.min(MAX_COLUMNS, Math.abs(c2 - c1) + 1);
    // A whole column selected: only down to its last filled row.
    if (rows > 500) {
      let last = 0;
      let empty = 0;
      for (let i = 0; i < rows && empty < 200; i += 1) {
        if (Array.from({ length: columns }, (_, c) => c).some((c) => filled(m, sheet, top + i, left + c))) {
          last = i;
          empty = 0;
        } else empty += 1;
      }
      rows = last + 1;
    }
    return { sheet, row: top, column: left, rows, columns };
  }
  let [top, left, bottom, right] = [row, column, row, column];
  const any = (r: number, from: number, to: number) => {
    for (let c = from; c <= to; c += 1) if (filled(m, sheet, r, c)) return true;
    return false;
  };
  const anyDown = (c: number, from: number, to: number) => {
    for (let r = from; r <= to; r += 1) if (filled(m, sheet, r, c)) return true;
    return false;
  };
  for (let grew = true; grew; ) {
    grew = false;
    while (right - left < MAX_COLUMNS && anyDown(right + 1, top, bottom)) { right += 1; grew = true; }
    while (left > 1 && anyDown(left - 1, top, bottom)) { left -= 1; grew = true; }
    while (bottom - top < MAX_ROWS && any(bottom + 1, left, right)) { bottom += 1; grew = true; }
    while (top > 1 && any(top - 1, left, right)) { top -= 1; grew = true; }
  }
  return { sheet, row: top, column: left, rows: bottom - top + 1, columns: right - left + 1 };
}

export function read(m: DataModel, g: Region): string[][] {
  return Array.from({ length: g.rows }, (_, r) => Array.from({ length: g.columns }, (_, c) => m.getCellContent(g.sheet, g.row + r, g.column + c)));
}

const quote = (v: string) => (/["\t\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function write(m: DataModel, at: { sheet: number; row: number; column: number }, cells: string[][]): void {
  if (!cells.length || !cells[0]!.length) return;
  // The engine writes from the selected cell, and selects what it wrote.
  m.setSelectedCell(at.row, at.column);
  m.pasteCsvText({ sheet: at.sheet, row: at.row, column: at.column, width: cells[0]!.length, height: cells.length }, cells.map((r) => r.map(quote).join('\t')).join('\n'));
}

/** The whole block selected again (the engine selects only what it wrote), so the next tool takes the same one. */
function select(m: DataModel, g: Region): void {
  m.setSelectedCell(g.row, g.column);
  m.setSelectedRange(g.row, g.column, g.row + g.rows - 1, g.column + g.columns - 1);
}

/** A formula moved by some rows: what it points at in this sheet moves with it, unless its row is fixed ($). */
export function moveFormula(formula: string, by: number): string {
  if (!by || !formula.startsWith('=')) return formula;
  return formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'![$A-Za-z0-9:]+|[A-Za-z_][\w.]*!\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|(?<![\w.$])(\$?[A-Za-z]{1,3})(\$?)(\d+)(?![\w(.])/g, (all, col: string | undefined, fixed: string, row: string) => {
    if (col === undefined || fixed) return all;
    const next = Number(row) + by;
    return next >= 1 ? `${col}${next}` : '#REF!';
  });
}

/** A header: words over a column of something else. */
export function looksLikeHeader(m: DataModel, g: Region): boolean {
  if (g.rows < 2) return false;
  const numeric = (v: string) => v !== '' && Number.isFinite(Number(v.replace(/[\s,$€£¥៛%]/g, '')));
  let words = 0;
  let over = 0;
  for (let c = 0; c < g.columns; c += 1) {
    const head = m.getFormattedCellValue(g.sheet, g.row, g.column + c);
    if (!head || numeric(head)) return false;
    words += 1;
    if (numeric(m.getFormattedCellValue(g.sheet, g.row + 1, g.column + c))) over += 1;
  }
  return words === g.columns && (over > 0 || g.rows > 2);
}

type Key = { kind: 0; n: number } | { kind: 1; s: string } | { kind: 2 };

/** Numbers (and dates as they are kept) before words; empty cells always last. */
function keyOf(content: string, shown: string): Key {
  if (!shown && !content) return { kind: 2 };
  const raw = content.startsWith('=') ? shown : content;
  const n = Number(raw.replace(/[\s,$€£¥៛]/g, '').replace(/%$/, ''));
  if (raw.trim() !== '' && Number.isFinite(n)) return { kind: 0, n };
  const day = /^\d{4}-\d{2}-\d{2}/.test(shown) ? Date.parse(shown) : NaN;
  return Number.isFinite(day) ? { kind: 0, n: day } : { kind: 1, s: shown.toLowerCase() };
}

export function compare(a: Key, b: Key, direction: 1 | -1): number {
  if (a.kind === 2 || b.kind === 2) return Number(a.kind === 2) - Number(b.kind === 2);
  if (a.kind !== b.kind) return (a.kind - b.kind) * direction;
  return (a.kind === 0 ? a.n - (b as { n: number }).n : a.s.localeCompare((b as { s: string }).s, undefined, { numeric: true })) * direction;
}

/** Sorts a block by one column; a header stays on top. How many rows moved. */
export function sortRegion(m: DataModel, g: Region, column: number, direction: 1 | -1, header: boolean): number {
  const from = header ? 1 : 0;
  const cells = read(m, g).slice(from);
  if (cells.length < 2) return 0;
  const rows = cells.map((row, i) => ({ row, i, key: keyOf(row[column] ?? '', m.getFormattedCellValue(g.sheet, g.row + from + i, g.column + column)) }));
  const sorted = [...rows].sort((a, b) => compare(a.key, b.key, direction) || a.i - b.i);
  const moved = sorted.filter((r, i) => r.i !== i).length;
  if (moved) {
    write(m, { sheet: g.sheet, row: g.row + from, column: g.column }, sorted.map((r, i) => r.row.map((v) => moveFormula(v, i - r.i))));
    select(m, g);
  }
  return moved;
}

/** The different values of a column, as shown, most common first. */
export function valuesIn(m: DataModel, g: Region, column: number, header: boolean): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (let r = header ? 1 : 0; r < g.rows; r += 1) {
    const v = m.getFormattedCellValue(g.sheet, g.row + r, g.column + column);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** Shows only the rows whose value is kept (null: all of them). How many are shown. */
export function filterRegion(m: DataModel, g: Region, column: number, header: boolean, keep: Set<string> | null): number {
  const first = g.row + (header ? 1 : 0);
  const last = g.row + g.rows - 1;
  let shown = 0;
  let run = first;
  let hidden: boolean | null = null;
  const flush = (to: number) => {
    if (hidden !== null && to >= run) m.setRowsHidden(g.sheet, run, to, hidden);
  };
  for (let r = first; r <= last; r += 1) {
    const hide = keep !== null && !keep.has(m.getFormattedCellValue(g.sheet, r, g.column + column));
    if (!hide) shown += 1;
    if (hide !== hidden) {
      flush(r - 1);
      run = r;
      hidden = hide;
    }
  }
  flush(last);
  // The engine selects the rows it hid; the next tool takes the same block.
  select(m, g);
  return shown;
}

/** Every hidden row of the sheet shown again, wherever the person is. How many there were. */
export function showAllRows(m: DataModel): number {
  const { sheet, row, column } = m.getSelectedView();
  let shown = 0;
  for (let r = 1, run = 0; r <= MAX_ROWS; r += 1) {
    const hidden = m.getRowHeight(sheet, r) === 0;
    if (hidden && !run) run = r;
    if (run && (!hidden || r === MAX_ROWS)) {
      m.setRowsHidden(sheet, run, hidden ? r : r - 1, false);
      shown += r - run + (hidden ? 1 : 0);
      run = 0;
    }
  }
  if (shown) m.setSelectedCell(row, column);
  return shown;
}

/** What to search: the cells selected, or with one cell selected, all the sheet holds. */
export function searchRegion(m: DataModel): Region {
  const { sheet, range } = m.getSelectedView();
  if (range[0] !== range[2] || range[1] !== range[3]) return regionAt(m);
  let rows = 1;
  let columns = 1;
  for (let r = 1, empty = 0; r <= MAX_ROWS && empty < 100; r += 1) {
    let any = false;
    for (let c = 1; c <= 100; c += 1) {
      if (!filled(m, sheet, r, c)) continue;
      any = true;
      columns = Math.max(columns, c);
    }
    if (any) rows = r;
    empty = any ? 0 : empty + 1;
  }
  return { sheet, row: 1, column: 1, rows, columns };
}

export interface Hit {
  row: number;
  column: number;
}

/** Cells holding some text, in reading order. */
export function findIn(m: DataModel, g: Region, text: string): Hit[] {
  const want = text.toLowerCase();
  const out: Hit[] = [];
  if (!want.trim()) return out;
  for (let r = 0; r < g.rows; r += 1) {
    for (let c = 0; c < g.columns; c += 1) {
      const content = m.getCellContent(g.sheet, g.row + r, g.column + c);
      if (content && (content.toLowerCase().includes(want) || m.getFormattedCellValue(g.sheet, g.row + r, g.column + c).toLowerCase().includes(want))) out.push({ row: g.row + r, column: g.column + c });
    }
  }
  return out;
}

/** Replaces text in cells that hold it (never inside formulas). How many cells changed. */
export function replaceIn(m: DataModel, g: Region, text: string, swap: string): number {
  if (!text) return 0;
  const pattern = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  let changed = 0;
  const next = read(m, g).map((row) => row.map((v) => {
    if (v.startsWith('=') || !pattern.test(v)) return v;
    pattern.lastIndex = 0;
    changed += 1;
    return v.replace(pattern, () => swap);
  }));
  if (changed) write(m, g, next);
  return changed;
}

/** Takes away rows that repeat an earlier one. How many. */
export function removeDuplicates(m: DataModel, g: Region, header: boolean): number {
  const from = header ? 1 : 0;
  const seen = new Set<string>();
  const cells = read(m, g).slice(from);
  const kept: { row: string[]; i: number }[] = [];
  cells.forEach((row, i) => {
    const key = row.map((_, c) => m.getFormattedCellValue(g.sheet, g.row + from + i, g.column + c)).join('\u0001');
    if (seen.has(key)) return;
    seen.add(key);
    kept.push({ row, i });
  });
  const gone = cells.length - kept.length;
  if (gone) {
    const blank = Array.from({ length: gone }, () => Array<string>(g.columns).fill(''));
    write(m, { sheet: g.sheet, row: g.row + from, column: g.column }, [...kept.map((k, i) => k.row.map((v) => moveFormula(v, i - k.i))), ...blank]);
    select(m, { ...g, rows: g.rows - gone });
  }
  return gone;
}

/** Spaces at the ends and doubled in the middle go. How many cells changed. */
export function trimSpaces(m: DataModel, g: Region): number {
  let changed = 0;
  const next = read(m, g).map((row) => row.map((v) => {
    if (v.startsWith('=')) return v;
    const clean = v.replace(/[\s ]+/g, ' ').trim();
    if (clean !== v) changed += 1;
    return clean;
  }));
  if (changed) write(m, g, next);
  return changed;
}

/** One column into several, at a separator. False when the cells to its right aren't empty. */
export function splitColumn(m: DataModel, g: Region, separator: string): boolean {
  const parts = read(m, { ...g, columns: 1 }).map(([v = '']) => (v.startsWith('=') ? [v] : v.split(separator).map((p) => p.trim())));
  const width = Math.max(1, ...parts.map((p) => p.length));
  if (width === 1) return false;
  for (let r = 0; r < g.rows; r += 1) for (let c = 1; c < width; c += 1) if (filled(m, g.sheet, g.row + r, g.column + c)) return false;
  write(m, g, parts.map((p) => [...p, ...Array<string>(width - p.length).fill('')]));
  return true;
}
