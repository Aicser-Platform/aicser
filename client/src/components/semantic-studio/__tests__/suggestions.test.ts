import { describe, expect, it } from 'vitest';
import { freshDefinitions, freshJoins, joinKey, packSuggestions } from '../suggestions';

describe('packSuggestions', () => {
  const table = {
    name: 'loans',
    columns: [
      { name: 'Current_Balance', type: 'DOUBLE' },
      { name: 'outstanding_principal', type: 'decimal(12,2)' },
      { name: 'branch', type: 'VARCHAR' },
      { name: 'loan_id', type: 'BIGINT' },
    ],
  };

  it('turns the pack measures this table has into SUM drafts', () => {
    expect(packSuggestions(['current_balance', 'outstanding_principal', 'missing'], table, [])).toEqual([
      { name: 'total_current_balance', title: 'Total Current Balance', expression: 'SUM(loans.Current_Balance)' },
      {
        name: 'total_outstanding_principal',
        title: 'Total outstanding principal',
        expression: 'SUM(loans.outstanding_principal)',
      },
    ]);
  });

  it('skips text columns and metrics that already exist', () => {
    expect(packSuggestions(['branch', 'current_balance'], table, ['total_current_balance'])).toEqual([]);
  });
});

describe('freshDefinitions', () => {
  it('drops what is defined by name or by the same expression under another name, and repeats', () => {
    const existing = [{ name: 'Revenue', expression: 'SUM(orders.amount)' }];
    const out = freshDefinitions(
      [
        { name: 'amount', expression: 'sum( "orders".amount )' },
        { name: 'revenue', expression: 'SUM(orders.net)' },
        { name: 'order_count', expression: 'COUNT(orders.id)' },
        { name: 'orders', expression: 'count(orders.id)' },
        { name: 'empty', expression: '' },
      ],
      existing
    );
    expect(out.map((d) => d.name)).toEqual(['order_count']);
  });
});

describe('freshJoins', () => {
  it('treats a join and its reverse as the same and keeps each once', () => {
    const existing = [
      { from_table: 'dim_device', from_column: 'device_key', to_table: 'sales', to_column: 'device_key' },
    ];
    const out = freshJoins(
      [
        { from_table: 'sales', from_column: 'device_key', to_table: 'dim_device', to_column: 'device_key' },
        { from_table: 'sales', from_column: 'channel_key', to_table: 'dim_channel', to_column: 'channel_key' },
        { from_table: 'dim_channel', from_column: 'channel_key', to_table: 'sales', to_column: 'channel_key' },
      ],
      existing
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.from_column).toBe('channel_key');
  });

  it('keeps joins to another connection apart from the same names inside this one', () => {
    const j = { from_table: 'a', from_column: 'id', to_table: 'b', to_column: 'a_id' };
    expect(joinKey(j)).not.toBe(joinKey({ ...j, to_data_source_id: 'other' }));
  });
});
