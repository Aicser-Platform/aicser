import { describe, expect, it } from 'vitest';
import { CELL, GAP, LABEL, PER_SHEET, combineForQuestion, fitInCell, grid, sheetLayout, tileLabel } from './pictureSheet';

const png = (name: string) => new File(['x'], name, { type: 'image/png' });
const csv = (name: string) => new File(['a,b'], name, { type: 'text/csv' });
const sheetOf = async (pictures: File[]) => new File(['s'], `Pictures 1–${pictures.length}.jpg`, { type: 'image/jpeg' });

describe('picture sheets (web)', () => {
  it('lays pictures out as square as it can, wider than tall', () => {
    expect(grid(1)).toEqual({ columns: 1, rows: 1 });
    expect(grid(5)).toEqual({ columns: 3, rows: 2 });
    expect(grid(9)).toEqual({ columns: 3, rows: 3 });
    const layout = sheetLayout(4);
    expect(layout.width).toBe(GAP + 2 * (CELL + GAP));
    expect(layout.cells[3]).toEqual({ x: GAP + CELL + GAP, y: GAP + CELL + GAP, width: CELL, height: CELL });
  });

  it('fits a picture in its cell under the label, never enlarged', () => {
    const cell = { x: 0, y: 0, width: CELL, height: CELL };
    expect(fitInCell(100, 50, cell)).toEqual({ x: 250, y: LABEL + Math.round((CELL - LABEL - 50) / 2), width: 100, height: 50 });
    const wide = fitInCell(2400, 600, cell);
    expect(wide.width).toBe(CELL);
    expect(wide.height).toBe(150);
  });

  it('numbers and names each tile, shortening long names', () => {
    expect(tileLabel(3, 'shot.png')).toBe('3 · shot.png');
    expect(tileLabel(1, 'x'.repeat(80))).toHaveLength(44);
  });

  it('one file goes as it is; several pictures go on one sheet; what does not fit is named', async () => {
    const one = csv('a.csv');
    expect(await combineForQuestion([one], sheetOf)).toEqual({ file: one, pictures: 0, left: [] });
    const shots = Array.from({ length: 11 }, (_, i) => png(`s${i + 1}.png`));
    const out = await combineForQuestion([csv('notes.csv'), ...shots], sheetOf);
    expect(out.file?.name).toBe(`Pictures 1–${PER_SHEET}.jpg`);
    expect(out.pictures).toBe(PER_SHEET);
    expect(out.left.map((f) => f.name)).toEqual(['notes.csv', 's10.png', 's11.png']);
  });

  it('a sheet that cannot be drawn sends the first picture alone', async () => {
    const out = await combineForQuestion([png('a.png'), png('b.png')], async () => {
      throw new Error('broken');
    });
    expect(out.file?.name).toBe('a.png');
    expect(out.left.map((f) => f.name)).toEqual(['b.png']);
  });
});
