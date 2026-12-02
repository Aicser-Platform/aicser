import { describe, expect, it } from 'vitest';
import { firstChange } from './followChange';

describe('following Aicser to its change', () => {
  it('finds the first block or slide that differs, including added and removed ones', () => {
    expect(firstChange([1, 2, 3], [1, 2, 3])).toBe(-1);
    expect(firstChange([{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 9 }])).toBe(1);
    expect(firstChange([1, 2], [1, 2, 3])).toBe(2);
    expect(firstChange([1, 2, 3], [1, 2])).toBe(1);
  });
});
