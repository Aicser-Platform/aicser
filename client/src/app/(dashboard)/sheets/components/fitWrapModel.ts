import { wrapFit, type WrapMeasure } from './fitWrap';

/** The slice of the spreadsheet engine wrap-fit uses. */
export interface WrapModel {
  getColumnWidth(sheet: number, column: number): number;
  getRowHeight(sheet: number, row: number): number;
  setColumnsWidth(sheet: number, columnStart: number, columnEnd: number, width: number): void;
  setRowsHeight(sheet: number, rowStart: number, rowEnd: number, height: number): void;
  getFormattedCellValue(sheet: number, row: number, column: number): string;
  getCellStyle(sheet: number, row: number, column: number): {
    style: { font: { sz: number; b: boolean }; alignment?: { wrap_text?: boolean } };
  };
  getColumnsWithData(sheet: number, row: number): ArrayLike<number>;
  getRowsWithData(sheet: number, column: number): ArrayLike<number>;
  setUserInput(sheet: number, row: number, column: number, input: string): void;
  updateRangeStyle(
    range: { sheet: number; row: number; column: number; width: number; height: number },
    path: string,
    value: string
  ): void;
}

const installed = new WeakSet<object>();
let canvas: CanvasRenderingContext2D | null | undefined;

function measurer(fontSize: number, bold: boolean): WrapMeasure {
  if (canvas === undefined) {
    canvas = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  }
  const family = sheetFontFamily();
  const font = `${bold ? 'bold ' : ''}${fontSize}px ${family}`;
  return (text) => {
    if (!canvas) return text.length * fontSize * 0.55;
    canvas.font = font;
    return canvas.measureText(text).width;
  };
}

function sheetFontFamily(): string {
  if (typeof document === 'undefined') return 'Calibri, Carlito, sans-serif';
  const el = document.querySelector('.wb-grid');
  const fromVar = el ? getComputedStyle(el).getPropertyValue('--palette-sheet-default-cell-font-family').trim() : '';
  return fromVar || 'Calibri, Carlito, sans-serif';
}

/** Grow this cell's column and its row so wrapped text is fully visible. No-op when wrap is off. */
export function fitWrappedCell(model: WrapModel, sheet: number, row: number, column: number): void {
  let style: WrapModel['getCellStyle'] extends (s: number, r: number, c: number) => infer R ? R : never;
  try {
    style = model.getCellStyle(sheet, row, column);
  } catch {
    return;
  }
  if (!style.style.alignment?.wrap_text) return;
  const text = model.getFormattedCellValue(sheet, row, column) ?? '';
  if (!text) return;
  const fontSize = style.style.font.sz || 13;
  const current = model.getColumnWidth(sheet, column);
  const fit = wrapFit(text, current, fontSize, measurer(fontSize, !!style.style.font.b));
  if (fit.columnWidth > current + 1) model.setColumnsWidth(sheet, column, column, fit.columnWidth);
  // The row must clear every wrapped cell in it, not only the one just edited.
  let height = fit.rowHeight;
  const cols = model.getColumnsWithData(sheet, row);
  for (let i = 0; i < cols.length; i += 1) {
    const col = cols[i]!;
    if (col === column) continue;
    let other: typeof style;
    try {
      other = model.getCellStyle(sheet, row, col);
    } catch {
      continue;
    }
    if (!other.style.alignment?.wrap_text) continue;
    const value = model.getFormattedCellValue(sheet, row, col) ?? '';
    if (!value) continue;
    const sz = other.style.font.sz || 13;
    const width = model.getColumnWidth(sheet, col);
    height = Math.max(height, wrapFit(value, width, sz, measurer(sz, !!other.style.font.b)).rowHeight);
  }
  if (height > model.getRowHeight(sheet, row) + 1) model.setRowsHeight(sheet, row, row, height);
}

const CELL_CAP = 800;

/** Fit every wrapped cell in a style range. A whole-sheet selection fits only cells that hold text. */
export function fitWrappedRange(
  model: WrapModel,
  range: { sheet: number; row: number; column: number; width: number; height: number }
): void {
  const cells: Array<[number, number]> = [];
  if (range.height * range.width <= CELL_CAP) {
    for (let r = 0; r < range.height; r += 1) {
      for (let c = 0; c < range.width; c += 1) cells.push([range.row + r, range.column + c]);
    }
  } else {
    const lastRow = range.row + range.height - 1;
    const cols = Math.min(range.width, 40);
    for (let c = 0; c < cols && cells.length < CELL_CAP; c += 1) {
      const rows = model.getRowsWithData(range.sheet, range.column + c);
      for (let i = 0; i < rows.length && cells.length < CELL_CAP; i += 1) {
        const row = rows[i]!;
        if (row >= range.row && row <= lastRow) cells.push([row, range.column + c]);
      }
    }
  }
  for (const [row, column] of cells) fitWrappedCell(model, range.sheet, row, column);
}

/**
 * After a wrap toggle or an edit of a wrapped cell, grow the column and the row. IronCalc itself
 * only sets the wrap flag and clips whatever does not fit.
 */
export function installWrapFit(model: WrapModel): void {
  if (installed.has(model)) return;
  installed.add(model);
  const setUserInput = model.setUserInput.bind(model);
  model.setUserInput = (sheet, row, column, input) => {
    setUserInput(sheet, row, column, input);
    fitWrappedCell(model, sheet, row, column);
  };
  const updateRangeStyle = model.updateRangeStyle.bind(model);
  model.updateRangeStyle = (range, path, value) => {
    updateRangeStyle(range, path, value);
    if (path === 'alignment.wrap_text' && value === 'true') fitWrappedRange(model, range);
  };
}
