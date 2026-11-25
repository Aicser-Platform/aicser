import { describe, expect, it } from 'vitest';
import { addCut, silences, skipTo, vtt, watchable } from './cuts';

describe('cuts', () => {
  it('joins cuts that touch, whichever way they were drawn', () => {
    expect(addCut([[1000, 5000]], 7000, 4990)).toEqual([[1000, 7000]]);
    expect(addCut([[1000, 2000]], 5000, 5050)).toEqual([[1000, 2000]]);
  });
  it('plays past a cut', () => {
    expect(skipTo(1500, [[1000, 2000]])).toBe(2000);
    expect(skipTo(2000, [[1000, 2000]])).toBeNull();
    expect(watchable(10_000, [[0, 1000], [9000, 99_000]])).toBe(8000);
  });
  it('finds long silences, keeping a little around the words', () => {
    expect(silences([{ at_ms: 15_000, end_ms: 30_000 }, { at_ms: 60_000, end_ms: 75_000 }], 120_000)).toEqual([[0, 14_000], [31_000, 59_000], [76_000, 120_000]]);
    expect(silences([], 120_000)).toEqual([]);
  });
  it('makes captions', () => {
    expect(vtt([{ at_ms: 0, end_ms: 1500, text: 'Hi --> there' }])).toContain('00:00:00.000 --> 00:00:01.500\nHi → there');
  });
});
