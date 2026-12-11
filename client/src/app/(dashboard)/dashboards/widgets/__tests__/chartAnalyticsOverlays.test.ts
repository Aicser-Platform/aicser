import { describe, expect, it } from 'vitest';
import {
  applyAnalyticsOverlays,
  computeLinearForecast,
  computeMovingAverage,
} from '../chartAnalyticsOverlays';

describe('chartAnalyticsOverlays', () => {
  it('computes moving average with leading nulls', () => {
    expect(computeMovingAverage([10, 20, 30, 40], 3)).toEqual([null, null, 20, 30]);
  });

  it('computes linear forecast and advances YYYY-MM labels', () => {
    const fc = computeLinearForecast([100, 110, 120, 130], ['2026-01', '2026-02', '2026-03', '2026-04'], 3);
    expect(fc).not.toBeNull();
    expect(fc?.futureLabels).toEqual(['2026-05', '2026-06', '2026-07']);
    // Connects seamlessly to last actual value (130), then projects 140, 150, 160
    expect(fc?.forecastValues).toEqual([null, null, null, 130, 140, 150, 160]);
  });

  it('applies moving average and forecast + confidence band to ECharts options', () => {
    const opts: Record<string, any> = {
      xAxis: [{ type: 'category', data: ['2026-01', '2026-02', '2026-03', '2026-04'] }],
      series: [{ name: 'Orders', type: 'line', data: [10, 20, 30, 40] }],
    };
    applyAnalyticsOverlays(opts, [10, 20, 30, 40], ['2026-01', '2026-02', '2026-03', '2026-04'], {
      showMovingAverage: true,
      movingAverageWindow: 2,
      showForecast: true,
      forecastPeriods: 2,
      forecastConfidence: true,
    });
    expect(opts.xAxis[0].data).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
    expect(opts.series.map((s: any) => s.name)).toEqual([
      'Orders',
      'Moving Avg (2)',
      'Forecast Low',
      'Confidence Band',
      'Forecast',
    ]);
    expect(opts.series[0].data).toEqual([10, 20, 30, 40, null, null]);
  });
});
