import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { filterRegion, findIn, looksLikeHeader, moveFormula, read, regionAt, removeDuplicates, replaceIn, searchRegion, showAllRows, sortRegion, splitColumn, trimSpaces, valuesIn, type DataModel } from '../sheetDataTools';

const require = createRequire(import.meta.url);
let make: (cells: string[][]) => DataModel & { undo(): void; setUserInput(s: number, r: number, c: number, v: string): void; setSelectedCell(r: number, c: number): void; setSelectedRange(a: number, b: number, c: number, d: number): void; getRowHeight(s: number, r: number): number };

beforeAll(async () => {
  const { initSync, Model } = await import('@ironcalc/wasm');
  initSync({ module: readFileSync(require.resolve('@ironcalc/wasm/wasm_bg.wasm')) });
  make = (cells) => {
    const m = new Model('t', 'en', 'UTC', 'en');
    cells.forEach((row, r) => row.forEach((v, c) => v && m.setUserInput(0, r + 1, c + 1, v)));
    m.setSelectedCell(1, 1);
    m.setSelectedRange(1, 1, 1, 1);
    return m as never;
  };
});
const shown = (m: DataModel, rows: number, columns: number) => Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => m.getFormattedCellValue(0, r + 1, c + 1)));

describe('the sheet’s data tools', () => {
  it('take the block around the cell, and know its header', () => {
    const m = make([['Name', 'Qty'], ['b', '2'], ['a', '10'], [], ['far']]);
    expect(regionAt(m)).toEqual({ sheet: 0, row: 1, column: 1, rows: 3, columns: 2 });
    expect(looksLikeHeader(m, regionAt(m))).toBe(true);
    expect(looksLikeHeader(make([['1', '2'], ['3', '4']]), { sheet: 0, row: 1, column: 1, rows: 2, columns: 2 })).toBe(false);
  });
  it('sort by a column, numbers as numbers, formulas with their row, and one undo takes it back', () => {
    const m = make([['Name', 'Qty', 'Twice'], ['b', '10', '=B2*2'], ['c', '', '=B3*2'], ['a', '9', '=B4*2']]);
    const g = regionAt(m);
    expect(sortRegion(m, g, 1, 1, true)).toBeGreaterThan(0);
    expect(shown(m, 4, 3)).toEqual([['Name', 'Qty', 'Twice'], ['a', '9', '18'], ['b', '10', '20'], ['c', '', '0']]);
    sortRegion(m, regionAt(m), 1, -1, true);
    expect(shown(m, 4, 1).flat()).toEqual(['Name', 'b', 'a', 'c']);
    m.undo();
    expect(shown(m, 4, 1).flat()).toEqual(['Name', 'a', 'b', 'c']);
  });
  it('move formulas as a copy would', () => {
    expect(moveFormula('=A2+$B$2+C$2&"A2"', 3)).toBe('=A5+$B$2+C$2&"A2"');
    expect(moveFormula('=SUM(A2:A4)+Sheet2!A2+\'My Sheet\'!B2+LOG10(A2)', 1)).toBe('=SUM(A3:A5)+Sheet2!A2+\'My Sheet\'!B2+LOG10(A3)');
    expect(moveFormula('=A1', -1)).toBe('=#REF!');
    expect(moveFormula('A1', 4)).toBe('A1');
  });
  it('filter by the values people keep, and show all again', () => {
    const m = make([['City', 'N'], ['PP', '1'], ['SR', '2'], ['PP', '3']]);
    const g = regionAt(m);
    expect(valuesIn(m, g, 0, true)).toEqual([{ value: 'PP', count: 2 }, { value: 'SR', count: 1 }]);
    expect(filterRegion(m, g, 0, true, new Set(['PP']))).toBe(2);
    expect(m.getRowHeight(0, 3)).toBe(0);
    expect(m.getRowHeight(0, 2)).toBeGreaterThan(0);
    expect(regionAt(m)).toEqual(g);
    m.setSelectedCell(9, 4);
    expect(showAllRows(m)).toBe(1);
    expect(m.getRowHeight(0, 3)).toBeGreaterThan(0);
    expect(showAllRows(m)).toBe(0);
  });
  it('search the whole sheet from one cell, or only what is selected', () => {
    const m = make([['a'], [], [], ['', '', 'far']]);
    expect(findIn(m, searchRegion(m), 'far')).toEqual([{ row: 4, column: 3 }]);
    m.setSelectedRange(1, 1, 2, 2);
    expect(findIn(m, searchRegion(m), 'far')).toEqual([]);
  });
  it('find and replace text, never inside formulas', () => {
    const m = make([['old price', '=CONCATENATE("old",1)'], ['OLD', 'x']]);
    const g = regionAt(m);
    expect(findIn(m, g, 'old').length).toBe(3);
    expect(replaceIn(m, g, 'old', 'new "x"')).toBe(2);
    expect(read(m, g)).toEqual([['new "x" price', '=CONCATENATE("old",1)'], ['new "x"', 'x']]);
  });
  it('tidy: repeated rows, spaces, one column into several', () => {
    const m = make([['n', 'v'], ['a', '1'], ['a', '1'], ['b', '2']]);
    expect(removeDuplicates(m, regionAt(m), true)).toBe(1);
    expect(shown(m, 4, 2)).toEqual([['n', 'v'], ['a', '1'], ['b', '2'], ['', '']]);
    const s = make([['  a   b '], ['c']]);
    expect(trimSpaces(s, { sheet: 0, row: 1, column: 1, rows: 2, columns: 1 })).toBe(1);
    expect(s.getCellContent(0, 1, 1)).toBe('a b');
    const p = make([['Sok, Dara'], ['Chan']]);
    const g = { sheet: 0, row: 1, column: 1, rows: 2, columns: 1 };
    expect(splitColumn(p, g, ',')).toBe(true);
    expect(shown(p, 2, 2)).toEqual([['Sok', 'Dara'], ['Chan', '']]);
    expect(splitColumn(make([['a,b', 'taken']]), { ...g, rows: 1 }, ',')).toBe(false);
  });
});
