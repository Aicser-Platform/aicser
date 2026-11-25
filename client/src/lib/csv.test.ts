import { describe, expect, it } from 'vitest';
import { csvCell, recordsToCsv, toCsv } from './csv';

describe('CSV for spreadsheets', () => {
  it('keeps text that would run as a formula as text', () => {
    for (const v of ['=1+1', "+cmd|' /C calc'!A0", "-2+3+cmd|' /C calc'!A0", '@SUM(A1)', '\t=1']) expect(csvCell(v)).toMatch(/^"?'/);
  });
  it('leaves ordinary values alone', () => {
    for (const v of ['-5', '+12.5%', '+855 12 345 678', '(1,234.00)'.replace(',', ''), 'plain', '-']) expect(csvCell(v)).toBe(v);
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(null)).toBe('');
  });
  it('quotes commas, quotes and line breaks', () => {
    expect(toCsv(['a,b'], [['say "hi"\nthere']])).toBe('"a,b"\r\n"say ""hi""\nthere"');
    expect(recordsToCsv([{ a: 1, b: { c: 2 } }])).toBe('a,b\r\n1,"{""c"":2}"');
    expect(recordsToCsv([])).toBe('');
  });
});
