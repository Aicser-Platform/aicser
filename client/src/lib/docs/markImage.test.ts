import { describe, expect, it } from 'vitest';
import { clearPaper, inkBox } from './markImage';

describe('a mark from a picture', () => {
  it('loses the paper and keeps the ink', () => {
    const px = new Uint8ClampedArray([255, 255, 255, 255, 30, 58, 95, 255, 200, 200, 200, 255, 160, 20, 40, 255]);
    clearPaper(px);
    expect(px[3]).toBe(0);
    expect(px[7]).toBe(255);
    expect(px[11]).toBeGreaterThan(0);
    expect(px[11]).toBeLessThan(255);
    expect(px[15]).toBe(255); // red stamp ink
  });
  it('is trimmed to the ink', () => {
    const px = new Uint8ClampedArray(4 * 10 * 10);
    px[(4 * 10 + 3) * 4 + 3] = 255;
    px[(6 * 10 + 7) * 4 + 3] = 255;
    expect(inkBox(px, 10, 10)).toEqual({ x: 3, y: 4, w: 5, h: 3 });
    expect(inkBox(new Uint8ClampedArray(400), 10, 10)).toBeNull();
  });
});
