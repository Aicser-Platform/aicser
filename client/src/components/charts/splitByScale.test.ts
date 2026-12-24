import { describe, expect, it } from 'vitest';
import { splitByScale } from './echartsToSharedWidget';

const s = (name: string, data: number[]) => ({ name, data });

describe('splitByScale', () => {
  it('puts a measure ten times smaller on its own axis', () => {
    const out = splitByScale([s('Count', [3, 5, 8]), s('Avg amount', [212, 168, 266])]);
    expect(out.primary.map((x) => x.name)).toEqual(['Avg amount']);
    expect(out.secondary.map((x) => x.name)).toEqual(['Count']);
  });
  it('keeps similar measures together, and one or four measures as they are', () => {
    expect(splitByScale([s('Revenue', [120, 90]), s('Cost', [40, 30])]).secondary).toEqual([]);
    expect(splitByScale([s('Only', [1])]).secondary).toEqual([]);
    const four = ['a', 'b', 'c', 'd'].map((n, i) => s(n, [10 ** i]));
    expect(splitByScale(four).secondary).toEqual([]);
  });
  it('never moves an empty measure or every measure', () => {
    expect(splitByScale([s('Zero', [0, 0]), s('Big', [500])]).secondary).toEqual([]);
  });
});
