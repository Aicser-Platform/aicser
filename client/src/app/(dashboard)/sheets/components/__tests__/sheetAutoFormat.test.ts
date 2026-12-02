import { describe, expect, it } from 'vitest';
import { applySheetFormat, selectedArea, type FormatModel, type SheetArea } from '../sheetAutoFormat';

function model(range: [number, number, number, number]): FormatModel & { styles: Array<[string, string, SheetArea]> } {
  const styles: Array<[string, string, SheetArea]> = [];
  return {
    styles,
    getSelectedView: () => ({ sheet: 0, range }),
    updateRangeStyle: (area, path, value) => styles.push([path, value, area]),
    setAreaWithBorder: () => undefined,
  };
}

describe('sheet autoformat', () => {
  it('refuses a select-all and formats a normal selection as currency', () => {
    expect(selectedArea(model([1, 1, 1048576, 16384]))).toBeNull();
    const sheet = model([2, 1, 8, 3]);
    expect(applySheetFormat(sheet, 'currency')).toBe(true);
    expect(sheet.styles).toEqual([['num_fmt', '#,##0.00', { sheet: 0, row: 2, column: 1, height: 7, width: 3 }]]);
  });

  it('wraps the selection and aligns it to the top so the extra row shows the text', () => {
    const sheet = model([1, 1, 1, 1]);
    expect(applySheetFormat(sheet, 'wrap')).toBe(true);
    expect(sheet.styles.map(([path]) => path)).toEqual(['alignment.wrap_text', 'alignment.vertical']);
  });
});
