import { describe, expect, it } from 'vitest';
import { formatIsoDateTime, formatTableCellValue } from './userFriendlyMessages';

describe('formatTableCellValue: timestamps', () => {
  it('reads a SQL timestamp as a date and time', () => {
    const shown = formatTableCellValue('2026-12-07T10:14:31.529130+00:00');
    expect(shown).not.toContain('T10');
    expect(shown).toMatch(/2026/);
    expect(shown).toMatch(/Dec/);
  });

  it('shows a midnight with no zone as a plain date', () => {
    expect(formatIsoDateTime('2025-07-01 00:00:00')).toBe(
      new Date('2025-07-01T00:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
    );
  });

  it('leaves other text alone', () => {
    expect(formatTableCellValue('Churned')).toBe('Churned');
    expect(formatTableCellValue('2026-12')).toBe('2026-12');
    expect(formatIsoDateTime('not a date')).toBeNull();
  });
});
