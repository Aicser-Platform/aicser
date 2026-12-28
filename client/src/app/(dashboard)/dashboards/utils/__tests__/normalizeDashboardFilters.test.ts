import { describe, expect, it } from 'vitest';
import { dashboardConfigFilters, desktopColumnFilters } from '../normalizeDashboardFilters';

const column = (name: string, extra: Record<string, unknown> = {}) => ({
  dataSourceId: 'ds1',
  tables: ['sales'],
  name,
  ref: name,
  kind: 'text',
  ...extra,
});

describe('filters the desktop app saved', () => {
  it('reads its column filters as this app’s controls', () => {
    const got = desktopColumnFilters([
      { id: 'col_city', label: 'City', type: 'choice', options: ['PP'], column: column('city') },
      { id: 'col_branch', type: 'choice', single: true, options: ['A'], column: column('branch') },
      { id: 'col_day', label: 'Day', type: 'range', options: [], column: column('day', { kind: 'date' }) },
      { id: 'col_amt', type: 'range', options: [], column: column('amount', { kind: 'number' }) },
      // Left out: the year of a date, a removed one, an odd name, one filling SQL marks.
      { id: 'col_y', type: 'choice', options: [2025], column: column('day', { part: 'year' }) },
      { id: 'col_h', type: 'choice', options: ['x'], hidden: true, column: column('h') },
      { id: 'col_o', type: 'choice', options: ['x'], column: column('a b') },
      { id: 'year', type: 'period', options: [2025], default: 2025 },
    ]);
    expect(got.map((f) => [f.id, f.type, f.field, f.tableName])).toEqual([
      ['desktop_col_city', 'checkbox', 'city', 'sales'],
      ['desktop_col_branch', 'dropdown', 'branch', 'sales'],
      ['desktop_col_day', 'dateRange', 'day', 'sales'],
      ['desktop_col_amt', 'slider', 'amount', 'sales'],
    ]);
  });

  it('keeps one filter per column, the dashboard’s own first', () => {
    const got = dashboardConfigFilters({
      global_filters: [{ id: 'web_city', type: 'dropdown', field: 'City', dataSourceId: 'ds1', tableName: 'sales' }],
      sql_filters: [
        { id: 'col_city', type: 'choice', options: ['PP'], column: column('city') },
        { id: 'col_region', type: 'choice', options: ['N'], column: column('region') },
      ],
    });
    expect(got.map((f) => f.id)).toEqual(['web_city', 'desktop_col_region']);
  });
});
