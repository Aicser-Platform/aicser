import { describe, expect, it } from 'vitest';
import { sqlInWords } from './sqlInWords';

describe('sqlInWords', () => {
  it('reads an aggregate per group with a filter, order and limit', () => {
    const read = sqlInWords(
      "SELECT region, SUM(amount) AS revenue, COUNT(*) FROM sales s JOIN regions r ON s.rid = r.id WHERE status = 'paid' AND s.year >= 2025 GROUP BY region ORDER BY revenue DESC LIMIT 5",
    );
    expect(read).toMatchObject({
      measures: [{ kind: 'named', column: 'revenue' }, { kind: 'count_rows' }],
      columns: ['region'],
      groups: ['region'],
      tables: ['sales', 'regions'],
      filters: ['status', 'year'],
      order: { column: 'revenue', desc: true },
      limit: 5,
    });
  });

  it('names plain aggregates by their column', () => {
    const read = sqlInWords('select avg(unit_price), count(distinct customer_id), max(t.qty) from orders');
    expect(read?.measures).toEqual([
      { kind: 'avg', column: 'unit price' },
      { kind: 'count_distinct', column: 'customer id' },
      { kind: 'max', column: 'qty' },
    ]);
  });

  it('reads the last select of a WITH query and skips its own names', () => {
    const read = sqlInWords('WITH m AS (SELECT month, sum(x) AS total FROM facts GROUP BY month) SELECT month, total FROM m ORDER BY 1');
    expect(read).toMatchObject({ columns: ['month', 'total'], tables: ['m'], order: { column: 'month', desc: false } });
  });

  it('notices select * and ignores keywords in strings and comments', () => {
    const read = sqlInWords("-- from nowhere\nSELECT * FROM events WHERE note = 'group by x'");
    expect(read).toMatchObject({ everyColumn: true, tables: ['events'], filters: ['note'], groups: [] });
  });

  it('gives null for what is not a query', () => {
    expect(sqlInWords('')).toBeNull();
    expect(sqlInWords('UPDATE t SET a = 1')).toBeNull();
  });
});
