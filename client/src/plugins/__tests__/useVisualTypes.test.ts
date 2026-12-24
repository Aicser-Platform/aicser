import { describe, expect, it } from 'vitest';
import {
  filterTemplatesByActivePlugins,
  isVisualTypeDisabledByPlugin,
  mergeActiveVisualChartTypes,
} from '../visualTypesRegistry';
import type { ActivePluginsPayload } from '@/services/pluginService';

describe('useVisualTypes helpers', () => {
  it('hides plugin-owned types when plugins are not loaded or disabled', () => {
    expect(isVisualTypeDisabledByPlugin('sankey', undefined)).toBe(true);
    expect(isVisualTypeDisabledByPlugin('bar', undefined)).toBe(false);

    const disabledPayload: ActivePluginsPayload = {
      active_plugins: [],
      visuals: [],
      connectors: [],
      disabled_chart_types: { sankey: 'Sankey Diagram' },
    };
    expect(isVisualTypeDisabledByPlugin('sankey', disabledPayload)).toBe(true);
    expect(mergeActiveVisualChartTypes(['bar', 'sankey'], disabledPayload)).toEqual(['bar']);
  });

  it('includes active plugin visuals and appends new plugin visuals without client changes', () => {
    const activePayload: ActivePluginsPayload = {
      active_plugins: ['sankey', 'custom_radar_pro'],
      visuals: [
        {
          chart_type: 'sankey',
          label: 'Sankey Diagram',
          bundle_url: '/api/plugins/sankey/assets/1.0.0/index.js',
          plugin_id: 'sankey',
        },
        {
          chart_type: 'custom_radar_pro',
          label: 'Radar Pro',
          bundle_url: '/api/plugins/custom_radar_pro/assets/1.0.0/index.js',
          plugin_id: 'custom_radar_pro',
        },
      ],
      connectors: [],
      disabled_chart_types: {},
    };

    expect(mergeActiveVisualChartTypes(['bar', 'sankey'], activePayload)).toEqual([
      'bar',
      'sankey',
      'custom_radar_pro',
    ]);

    const templates = filterTemplatesByActivePlugins(
      [
        { type: 'bar', name: 'Bar' },
        { type: 'sankey', name: 'Sankey' },
      ],
      activePayload,
      (v) => ({ type: v.chart_type, name: v.label }),
    );
    expect(templates.map((t) => t.type)).toEqual(['bar', 'sankey', 'custom_radar_pro']);
  });
});
