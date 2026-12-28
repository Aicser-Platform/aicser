import { describe, expect, it } from 'vitest';
import type { DashboardFilter } from '@/types/dashboard';
import { buildQuickFilter } from '../filterInference';
import type { RuntimeFilter } from '../filterOperators';
import { filterSummary, isYearList, wholeYear, yearsCovered } from '../filterSummary';

const t = (key: string) => key;
const f = (type: DashboardFilter['type']) => ({ id: '1', name: 'X', field: 'x', type }) as DashboardFilter;
const rt = (operator: string, value: unknown) => ({ field: 'x', operator, value, type: 'simple' }) as RuntimeFilter;

describe('filterSummary', () => {
  it('is empty when nothing is picked', () => {
    expect(filterSummary(f('dropdown'), [], [], t)).toBe('');
  });

  it('names the first value and counts the rest', () => {
    expect(filterSummary(f('checkbox'), [rt('in', ['a', 'b', 'c'])], [{ label: 'Alpha', value: 'a' }], t)).toBe(
      'Alpha +2'
    );
  });

  it('shows ranges, open ones included', () => {
    expect(filterSummary(f('slider'), [rt('>=', 1000), rt('<=', 5000)], [], t)).toBe('1,000 – 5,000');
    expect(filterSummary(f('slider'), [rt('>=', 1000)], [], t)).toBe('≥ 1,000');
    expect(filterSummary(f('dateRange'), [rt('>=', '2019-03-02'), rt('<=', '2019-04-09')], [], t)).toBe(
      '2019-03-02 – 2019-04-09'
    );
  });

  it('calls a whole year by its number', () => {
    expect(filterSummary(f('dateRange'), [rt('>=', '2019-01-01'), rt('<=', '2019-12-31')], [], t)).toBe('2019');
  });

  it('shows a text search without its wildcards', () => {
    expect(filterSummary(f('search'), [rt('like', '%kep%')], [], t)).toBe('kep');
  });
});

describe('years', () => {
  it('lists the years a date column covers, unless there are too many or none', () => {
    expect(yearsCovered('2024-02-01', '2026-11-30T00:00:00')).toEqual(['2024', '2025', '2026']);
    expect(yearsCovered('1990-01-01', '2026-01-01')).toEqual([]);
    expect(yearsCovered(null, null)).toEqual([]);
  });

  it('knows a whole year from a part of one', () => {
    expect(wholeYear('2025-01-01', '2025-12-31')).toBe('2025');
    expect(wholeYear('2025-01-01', '2025-06-30')).toBeNull();
    expect(wholeYear('2024-01-01', '2025-12-31')).toBeNull();
  });

  it('only treats a short list of years as years', () => {
    expect(isYearList([{ label: '2024', value: '2024' }])).toBe(true);
    expect(
      isYearList([
        { label: '2024', value: '2024' },
        { label: 'n/a', value: 'n/a' },
      ])
    ).toBe(false);
    expect(isYearList([])).toBe(false);
  });
});

describe('buildQuickFilter', () => {
  it('starts on All, so adding a filter never changes the numbers', () => {
    expect(buildQuickFilter({ field: 'open_date', columnType: 'date' })).toMatchObject({
      type: 'dateRange',
      field: 'open_date',
    });
    expect(buildQuickFilter({ field: 'open_date', columnType: 'date' }).defaultValue).toBeUndefined();
    expect(buildQuickFilter({ field: 'amount', columnType: 'integer' }).defaultValue).toBeUndefined();
  });

  it('picks a numeric year rather than ranging over it', () => {
    expect(buildQuickFilter({ field: 'open_year', columnType: 'integer' }).type).toBe('dropdown');
    expect(buildQuickFilter({ field: 'amount', columnType: 'integer' }).type).toBe('slider');
  });
});
