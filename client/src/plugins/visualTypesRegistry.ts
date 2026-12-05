import type { ActivePluginsPayload, ActiveVisualMeta } from '@/services/pluginService';

/**
 * Chart types whose implementation was extracted from Core into a Plug-in.
 * While `/api/plugins/active` is loading or when the plug-in is disabled/not installed,
 * these types must stay hidden from pickers, switchers, and templates.
 */
export const PLUGIN_OWNED_VISUAL_TYPES: ReadonlySet<string> = new Set([
  'sankey',
  'heatmap',
  'histogram',
]);

export function isVisualTypeDisabledByPlugin(
  chartType: string,
  activePlugins?: ActivePluginsPayload,
): boolean {
  const key = String(chartType || '').trim().toLowerCase();
  if (!key) return false;

  const activeSet = new Set(
    (activePlugins?.visuals ?? []).map((v) => v.chart_type.toLowerCase()),
  );
  if (activeSet.has(key)) return false;

  const disabledMap = activePlugins?.disabled_chart_types ?? {};
  if (Object.prototype.hasOwnProperty.call(disabledMap, key)) {
    return true;
  }

  return PLUGIN_OWNED_VISUAL_TYPES.has(key);
}

/**
 * Merge Core chart types with Active Plug-in visuals, hiding any disabled or
 * uninstalled plug-in-owned types.
 */
export function mergeActiveVisualChartTypes(
  baseTypes: readonly string[],
  activePlugins?: ActivePluginsPayload,
): string[] {
  const out = baseTypes.filter((t) => !isVisualTypeDisabledByPlugin(t, activePlugins));
  const seen = new Set(out.map((t) => t.toLowerCase()));

  for (const visual of activePlugins?.visuals ?? []) {
    const slug = String(visual.chart_type || '').trim().toLowerCase();
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out;
}

export function filterTemplatesByActivePlugins<T extends { type: string }>(
  templates: readonly T[],
  activePlugins?: ActivePluginsPayload,
  createPluginTemplate?: (visual: ActiveVisualMeta) => T,
): T[] {
  const filtered = templates.filter(
    (tpl) => !isVisualTypeDisabledByPlugin(tpl.type, activePlugins),
  );
  if (!createPluginTemplate) return filtered;

  const seen = new Set(filtered.map((tpl) => tpl.type.toLowerCase()));
  for (const visual of activePlugins?.visuals ?? []) {
    const slug = String(visual.chart_type || '').trim().toLowerCase();
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      filtered.push(createPluginTemplate(visual));
    }
  }
  return filtered;
}
