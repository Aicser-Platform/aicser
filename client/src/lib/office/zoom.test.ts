import { describe, expect, it } from 'vitest';
import { clampZoom, fitZoom } from './zoom';

describe('fitZoom', () => {
  const a4 = 210 * (96 / 25.4); // 794 px

  it('fits an A4 page on a phone, below the manual minimum', () => {
    expect(fitZoom(390, a4)).toBe(0.46);
    expect(fitZoom(390, a4)).toBeLessThan(clampZoom(0.1));
  });

  it('never enlarges past 100% on a wide screen, and is 100% when it cannot measure', () => {
    expect(fitZoom(1366, a4)).toBe(1);
    expect(fitZoom(0, a4)).toBe(1);
  });
});
