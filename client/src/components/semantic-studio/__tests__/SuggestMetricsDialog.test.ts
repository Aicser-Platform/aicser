import { describe, expect, it } from 'vitest';
import { packSuggestions } from '../SuggestMetricsDialog';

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
