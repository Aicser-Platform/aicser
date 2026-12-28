import { describe, expect, it } from 'vitest';
import { modelBrief } from '../modelBrief';

describe('modelBrief', () => {
  it('lists metrics with their state, dimensions and joins', () => {
    const text = modelBrief({
      metrics: [{ id: '1', name: 'Revenue', expression: 'SUM(amount)', certified: true } as never],
      dimensions: [{ id: '2', name: 'Month', expression: 'order_date', dimension_type: 'time' } as never],
      relationships: [
        { id: '3', from_table: 'orders', from_column: 'customer_id', to_table: 'customers', to_column: 'id', join_type: 'LEFT', cardinality: 'many_to_one', is_active: true } as never,
      ],
    });
    expect(text).toContain('- Revenue [official]: SUM(amount)');
    expect(text).toContain('- Month (time): order_date');
    expect(text).toContain('- orders.customer_id → customers.id (LEFT, many_to_one)');
  });

  it('stays short for a large model', () => {
    const metrics = Array.from({ length: 500 }, (_, i) => ({ id: String(i), name: `Metric ${i}`, expression: 'SUM(x)' }) as never);
    const text = modelBrief({ metrics });
    expect(text.length).toBeLessThanOrEqual(3801);
    expect(text.endsWith('…')).toBe(true);
  });
});
