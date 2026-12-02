import { describe, expect, it } from 'vitest';
import { cellsOf, cellsText, pasteCells } from './table';

describe('a table on a slide', () => {
  it('reads and writes its cells as text', () => {
    expect(cellsOf({ text: 'a\tb\nc' })).toEqual([['a', 'b'], ['c', '']]);
    expect(cellsText([['a', 'b\nb'], ['c', '']])).toBe('a\tb b\nc\t');
  });
  it('grows to hold what is pasted, within bounds', () => {
    expect(pasteCells([['a', 'b']], 0, 1, 'x\ty\r\nz\n')).toEqual([['a', 'x', 'y'], ['', 'z', '']]);
    expect(pasteCells([['a']], 0, 0, Array(99).fill('1').join('\n'))).toHaveLength(30);
  });
});
