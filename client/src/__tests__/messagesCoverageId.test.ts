import { describe, expect, it } from 'vitest';
import { computeCoverage } from '../../scripts/i18n-coverage.mjs';

describe('i18n indonesian (id) coverage gate', () => {
  // Baseline locked at Week 4 (Batch 2 + Batch 3): 74.36% coverage (14,227 translated keys out of 19,133 total)
  // This baseline threshold increases as translation batches land.
  const MINIMUM_COVERAGE_PERCENT = 74.0;
  const MINIMUM_TRANSLATED_KEYS = 14200;

  it('maintains or improves id translation coverage without regressions', () => {
    const { totals } = computeCoverage();

    expect(totals.missing).toBe(0);
    expect(totals.translated).toBeGreaterThanOrEqual(MINIMUM_TRANSLATED_KEYS);
    expect(totals.coveragePct).toBeGreaterThanOrEqual(MINIMUM_COVERAGE_PERCENT);
  });
});
