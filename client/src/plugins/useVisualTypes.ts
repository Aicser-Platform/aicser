'use client';

import { useCallback, useMemo } from 'react';
import {
  useActivePlugins,
  type ActiveVisualMeta,
} from '@/plugins/usePlugins';
import {
  filterTemplatesByActivePlugins,
  isVisualTypeDisabledByPlugin,
  mergeActiveVisualChartTypes,
  PLUGIN_OWNED_VISUAL_TYPES,
} from '@/plugins/visualTypesRegistry';

export {
  filterTemplatesByActivePlugins,
  isVisualTypeDisabledByPlugin,
  mergeActiveVisualChartTypes,
  PLUGIN_OWNED_VISUAL_TYPES,
};

export function useVisualTypes() {
  const { data: activePlugins, isLoading } = useActivePlugins();

  const activeVisuals = useMemo(
    () => activePlugins?.visuals ?? [],
    [activePlugins],
  );

  const activePluginTypes = useMemo(
    () => new Set(activeVisuals.map((v) => v.chart_type.toLowerCase())),
    [activeVisuals],
  );

  const disabledPluginTypes = useMemo(
    () =>
      new Set(
        Object.keys(activePlugins?.disabled_chart_types ?? {}).map((k) =>
          k.toLowerCase(),
        ),
      ),
    [activePlugins],
  );

  const isVisualActive = useCallback(
    (chartType: string) => !isVisualTypeDisabledByPlugin(chartType, activePlugins),
    [activePlugins],
  );

  const filterChartTypes = useCallback(
    (baseTypes: readonly string[]) =>
      mergeActiveVisualChartTypes(baseTypes, activePlugins),
    [activePlugins],
  );

  const filterTemplates = useCallback(
    <T extends { type: string }>(
      templates: readonly T[],
      createPluginTemplate?: (visual: ActiveVisualMeta) => T,
    ) => filterTemplatesByActivePlugins(templates, activePlugins, createPluginTemplate),
    [activePlugins],
  );

  return {
    activePlugins,
    activeVisuals,
    activePluginTypes,
    disabledPluginTypes,
    isVisualActive,
    filterChartTypes,
    filterTemplates,
    isLoading,
  };
}
