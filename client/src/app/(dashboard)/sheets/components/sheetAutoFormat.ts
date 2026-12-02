/** Formats for the cells you have selected: numbers, a header, bands, a totals row, or wrap-and-fit. */

export type SheetFormat =
  | 'currency'
  | 'accounting'
  | 'percent'
  | 'date'
  | 'number'
  | 'header'
  | 'banded'
  | 'totals'
  | 'wrap';

export interface SheetArea {
  sheet: number;
  row: number;
  column: number;
  width: number;
  height: number;
}

export interface FormatModel {
  getSelectedView(): { sheet: number; range: [number, number, number, number] };
  updateRangeStyle(range: SheetArea, path: string, value: string): void;
  // `never` so the engine's border enum (a narrower parameter) still satisfies this.
  setAreaWithBorder(area: SheetArea, border: never): void;
}

const WHOLE_SHEET = 5_000;

/** The selection, or null when it is the whole sheet (select-all) and formatting it would paint every cell. */
export function selectedArea(model: FormatModel): SheetArea | null {
  const { sheet, range } = model.getSelectedView();
  const [r1, c1, r2, c2] = range;
  const row = Math.min(r1, r2);
  const column = Math.min(c1, c2);
  const height = Math.abs(r2 - r1) + 1;
  const width = Math.abs(c2 - c1) + 1;
  if (height > WHOLE_SHEET || width > 200) return null;
  return { sheet, row, column, width, height };
}

const NUMBER: Record<'currency' | 'accounting' | 'percent' | 'date' | 'number', string> = {
  currency: '#,##0.00',
  accounting: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)',
  percent: '0.0%',
  date: 'yyyy-mm-dd',
  number: '#,##0',
};

const slice = (area: SheetArea, rowOffset: number, height: number): SheetArea => ({
  ...area,
  row: area.row + rowOffset,
  height,
});

/** Apply a format to the selection. Returns false when the selection is too large to format at once. */
export function applySheetFormat(model: FormatModel, format: SheetFormat): boolean {
  const area = selectedArea(model);
  if (!area) return false;
  if (format in NUMBER) {
    model.updateRangeStyle(area, 'num_fmt', NUMBER[format as keyof typeof NUMBER]);
    return true;
  }
  if (format === 'wrap') {
    model.updateRangeStyle(area, 'alignment.wrap_text', 'true');
    model.updateRangeStyle(area, 'alignment.vertical', 'top');
    return true;
  }
  if (format === 'header') {
    const head = slice(area, 0, 1);
    model.updateRangeStyle(head, 'font.b', 'true');
    model.updateRangeStyle(head, 'font.color', '#ffffff');
    model.updateRangeStyle(head, 'fill.color', '#1f4e79');
    model.setAreaWithBorder(head, { type: 'Bottom', item: { style: 'medium', color: '#1f4e79' } } as never);
    return true;
  }
  if (format === 'banded') {
    const start = area.height > 1 ? 1 : 0;
    for (let i = start; i < area.height; i += 1) {
      if ((i - start) % 2 === 0) model.updateRangeStyle(slice(area, i, 1), 'fill.color', '#e8eef6');
    }
    return true;
  }
  const foot = slice(area, area.height - 1, 1);
  model.updateRangeStyle(foot, 'font.b', 'true');
  model.updateRangeStyle(foot, 'fill.color', '#eef2f7');
  model.setAreaWithBorder(foot, { type: 'Top', item: { style: 'medium', color: '#1f4e79' } } as never);
  return true;
}
