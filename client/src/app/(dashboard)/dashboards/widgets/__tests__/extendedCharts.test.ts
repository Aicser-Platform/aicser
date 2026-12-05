import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHART_TEXT,
  bulletParts,
  funnelLabels,
  waterfallItems,
} from '../extendedCharts';
import { buildChartOptions } from '../ChartOptionsBuilder';

const fmt = (v: number) => String(v);
const T = DEFAULT_CHART_TEXT;

describe('waterfall', () => {
  it('floats each step from the running total, also below zero, and closes with a total', () => {
    const items = waterfallItems([100, -250, 40], true);
    expect(items.map((i) => [i.start, i.end])).toEqual([[0, 100], [100, -150], [-150, -110], [0, -110]]);
    expect(items.map((i) => i.kind)).toEqual(['up', 'down', 'up', 'total']);
  });

  it('adds a Total category and no invisible helper series', () => {
    const option = buildChartOptions('waterfall', { x: ['A', 'B'], y: [5, -2] } as never, {});
    expect(option.xAxis[0].data).toEqual(['A', 'B', 'Total']);
    expect(option.series.every((s: { type: string }) => s.type === 'custom')).toBe(true);
  });
});

describe('bullet', () => {
  it('reads the target from y2 (not the actual) and sizes bands from each target', () => {
    const parts = bulletParts(
      { x: ['Paid', 'Open'], y: [90, 20], y2: [100, 50], series: [{ name: 'Total', data: [90, 20] }] } as never,
      '#0aa',
      fmt,
      T,
      { warnPct: 60, okPct: 80 },
    );
    const series = parts.series as Array<{ type: string; data: Array<number | number[]> }>;
    const bands = series.slice(0, 3).map((s) => s.data);
    expect(bands[0]).toEqual([60, 30]); // poor: 0–60% of each row's target
    expect(bands[1]).toEqual([20, 10]); // fair: 60–80%
    const marks = series.find((s) => s.type === 'scatter')!;
    expect(marks.data).toEqual([[100, 0], [50, 1]]);
  });

  it('draws no bands or target line when there is no target', () => {
    const parts = bulletParts({ x: ['A'], y: [0.4] } as never, '#0aa', fmt, T, { warnPct: 60, okPct: 80 });
    const series = parts.series as Array<{ type: string }>;
    expect(series).toHaveLength(1); // the actual bar only: no bands, no target marks
    // Small values keep a small axis (no forced 0–110).
    expect(parts.valueMax as number).toBeLessThan(1);
  });
});

describe('funnel', () => {
  it('reads values from series when y is empty and labels shares of the top stage', () => {
    const f = funnelLabels({ x: ['Visit', 'Buy'], y: [], series: [{ name: 'n', data: [200, 50] }] } as never, fmt, T);
    expect(f.data).toEqual([{ name: 'Visit', value: 200 }, { name: 'Buy', value: 50 }]);
    const label = (f.label as { formatter: (p: { name: string; value: number }) => string }).formatter({ name: 'Buy', value: 50 });
    expect(label).toContain('25%');
  });
});
