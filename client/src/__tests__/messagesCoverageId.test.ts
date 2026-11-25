import { describe, expect, it } from 'vitest';
import { computeCoverage } from '../../scripts/i18n-coverage.mjs';

describe('i18n indonesian (id) coverage gate', () => {
  // Baseline locked at Week 3 (Batch 2: data_platform, data_source_detail, data_source_modal, dashboards, dashboards_page, dashboard_tabs, embed_modal): 70.63% coverage (11,254 translated keys out of 15,933 total)
  // This baseline threshold increases as translation batches land.
  const MINIMUM_COVERAGE_PERCENT = 70.0;
  const MINIMUM_TRANSLATED_KEYS = 11200;

  it('maintains or improves id translation coverage without regressions', () => {
    const { totals } = computeCoverage();

    expect(totals.missing).toBe(0);
    expect(totals.translated).toBeGreaterThanOrEqual(MINIMUM_TRANSLATED_KEYS);
    expect(totals.coveragePct).toBeGreaterThanOrEqual(MINIMUM_COVERAGE_PERCENT);
  });
});
