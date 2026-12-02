import { describe, expect, it } from 'vitest';
import { cellBox } from '../sheetMathLayout';

const height = () => 20;
const width = () => 64;

describe('sheet math layout', () => {
  it('places a cell under the headers, and hides one scrolled out of the frozen gap', () => {
    const first = cellBox(1, 1, { frozenRows: 0, frozenCols: 0, topRow: 1, leftColumn: 1 }, height, width);
    expect(first).toEqual({ x: 30, y: 28, w: 64, h: 20 });
    const third = cellBox(3, 2, { frozenRows: 0, frozenCols: 0, topRow: 1, leftColumn: 1 }, height, width);
    expect(third).toEqual({ x: 30 + 64, y: 28 + 40, w: 64, h: 20 });
    expect(cellBox(2, 1, { frozenRows: 1, frozenCols: 0, topRow: 10, leftColumn: 1 }, height, width)).toBeNull();
  });
});
