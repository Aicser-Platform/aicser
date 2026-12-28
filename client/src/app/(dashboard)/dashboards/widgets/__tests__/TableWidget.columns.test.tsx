import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { TableWidget, isTextColumn } from '../TableWidget';

describe('TableWidget with the columns of its own SQL', () => {
  it('shows names and dates as written, under their own headings', () => {
    const data = {
      x: [1691, 1137],
      y: ['Pailin', 'Kep'],
      x_name: 'loan_ref',
      series: [
        { name: 'province', data: ['Pailin', 'Kep'] },
        { name: 'open_date', data: ['2026-03-05', '2026-04-09'] },
        { name: 'amount', data: [60000, 59900] },
      ],
    };
    const { container } = render(<TableWidget data={data} config={{ pageSize: 10 }} />);
    const text = container.textContent || '';
    expect(text).toContain('Pailin');
    expect(text).toContain('Loan Ref');
    expect(text).not.toContain('2.0k');
    expect(text).toMatch(/60(\.0)?k/i);
  });

  it('knows text from numbers', () => {
    expect(isTextColumn('province', [null, 'Kep'])).toBe(true);
    expect(isTextColumn('amount', [1, null, '2.5'])).toBe(false);
  });
});
