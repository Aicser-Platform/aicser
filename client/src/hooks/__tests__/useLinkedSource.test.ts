import { describe, expect, it } from 'vitest';
import { linkedTableName } from '../useLinkedSource';

const schema = {
  linked_tables: {
    T03_AGRMT: { source: 'a', table: 'data' },
    orders: { source: 'b', table: 'orders', schema: 'public' },
    shop_orders: { source: 'b', table: 'orders', schema: 'shop' },
  },
};

describe('linkedTableName', () => {
  it('gives the name a table has in the set', () => {
    expect(linkedTableName(schema, 'a', 'data', 'public')).toBe('T03_AGRMT');
    expect(linkedTableName(schema, 'b', 'orders', 'shop')).toBe('shop_orders');
    expect(linkedTableName(schema, 'c', 'orders')).toBeNull();
    expect(linkedTableName(null, 'a', 'data')).toBeNull();
  });
});
