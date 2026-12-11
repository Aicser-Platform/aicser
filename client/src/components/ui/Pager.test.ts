import { describe, expect, it } from 'vitest';
import { pageNumbers } from './Pager';

describe('pageNumbers', () => {
  it('shows the ends and the neighbours, with gaps only where pages are left out', () => {
    expect(pageNumbers(1, 1)).toEqual([1]);
    expect(pageNumbers(1, 3)).toEqual([1, 2, 3]);
    expect(pageNumbers(5, 10)).toEqual([1, 0, 4, 5, 6, 0, 10]);
    expect(pageNumbers(3, 10)).toEqual([1, 2, 3, 4, 0, 10]);
  });
});
