import { describe, expect, it } from 'vitest';
import { WRAP_COLUMN_CAP, wrapFit, wrappedLines } from '../fitWrap';

/** A stand-in for canvas measureText: each character is 8px, so widths are obvious. */
const measure = (text: string) => text.length * 8;

describe('wrap fit', () => {
  it('keeps a short value in its column and on one line', () => {
    const fit = wrapFit('Rent', 120, 13, measure);
    expect(fit.columnWidth).toBe(120);
    expect(fit.lines).toBe(1);
    expect(fit.rowHeight).toBe(8 + 13);
  });

  it('grows the column up to the cap, then the row, for a long sentence', () => {
    const text = 'The service starts on the date both parties sign and continues for twelve months.';
    const fit = wrapFit(text, 80, 13, measure);
    expect(fit.columnWidth).toBe(WRAP_COLUMN_CAP);
    expect(fit.lines).toBeGreaterThan(1);
    expect(fit.rowHeight).toBeGreaterThan(8 + 13);
    const drawn = wrappedLines(text, fit.columnWidth - 8, measure);
    expect(drawn.every((line) => measure(line) <= fit.columnWidth - 8)).toBe(true);
  });

  it('grows the column past the cap so a single word is not cut off', () => {
    const word = 'A'.repeat(80);
    const fit = wrapFit(word, 80, 13, measure);
    expect(fit.columnWidth).toBeGreaterThan(WRAP_COLUMN_CAP);
    expect(fit.lines).toBe(1);
  });
});
