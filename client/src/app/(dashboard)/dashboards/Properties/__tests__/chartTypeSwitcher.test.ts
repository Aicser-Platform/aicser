import { describe, expect, it } from 'vitest';
import { buildDashboardChartTypeSwitcherOptions } from '../dashboardChartTypeSwitcher';

const enabled = (type: string, q: any, activePlugins?: any) =>
  buildDashboardChartTypeSwitcherOptions(type, q, activePlugins).filter((o) => !('disabled' in o && o.disabled)).map((o) => o.type);

describe('chart type switcher', () => {
  const bar = { x: 'province', yMetrics: [{ field: 'sales', aggregation: 'sum' }] };

  it('offers map, funnel, treemap and waterfall whenever there is a category and a number', () => {
    const types = enabled('bar', bar);
    for (const t of ['geo', 'funnel', 'treemap', 'waterfall', 'gauge']) expect(types).toContain(t);
    expect(types).not.toContain('heatmap');
  });

  it('keeps Map reachable after switching away from it, so the map can come back', () => {
    expect(enabled('pie', bar)).toContain('geo');
    expect(enabled('stat', bar)).toContain('geo');
  });

  it('offers a heatmap when the heatmap plug-in is active and there is a second category', () => {
    const withHeatmap = {
      active_plugins: ['heatmap'],
      visuals: [{ chart_type: 'heatmap', label: 'Heatmap', bundle_url: '/api/plugins/heatmap/assets/1.0.0/index.js', plugin_id: 'heatmap' }],
      connectors: [],
      disabled_chart_types: {},
    };
    expect(enabled('bar', { ...bar, groupField: 'region' }, withHeatmap)).toContain('heatmap');
    expect(enabled('bar', { ...bar, groupField: 'region' })).not.toContain('heatmap');
  });

  it('offers nothing extended without fields', () => {
    expect(enabled('bar', {})).not.toContain('geo');
  });
});
