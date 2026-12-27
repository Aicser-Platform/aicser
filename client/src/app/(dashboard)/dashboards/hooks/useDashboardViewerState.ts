'use client';

import { navigationFromConfig } from '../utils/dashboardNavigation';
import { anchorRelativeDateDefaults } from '../utils/anchorDateDefaults';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { chartService } from '../services/chartService';
import {
  fetchWidgetChartData,
  refreshWidgetsBatchData,
} from '../services/dashboardDataService';
import { useDashboardCrossFilter } from './useDashboardCrossFilter';
import {
  buildDefaultRuntimeFilters,
  type RuntimeFilter,
} from '../utils/filterOperators';
import { getAffectedWidgetIds } from '../utils/affectedWidgetIds';
import {
  decodeParametersParam,
  effectiveParameterValues,
  encodeParametersParam,
  readParameters,
  widgetParameterIds,
} from '../utils/dashboardParameters';
import type { DashboardParameter, DashboardViewState, ParameterValues } from '@/types/dashboard';
import { mergeFilterConfigs, mergeFilterDefaults } from '../utils/filterConfigMerge';
import { partitionSeriesData } from '../utils/chartDataProcessing';
import { executiveMetaFromConfig } from '../utils/dashboardExecutiveMeta';
import {
  DEFAULT_AUTO_REFRESH_MINUTES,
  formatLastRefreshed,
  isDataWidget,
  runWithConcurrency,
} from '../utils/dashboardRefresh';
import { filterVisibleLayout, filterVisibleWidgets } from '../utils/dashboardViewerScope';
import {
  fetchEmbedDashboardPayload,
  mapEmbedLayout,
  normalizeEmbedWidget,
} from '../utils/embedDashboard';
import type { DashboardFilter } from '@/types/dashboard';
import type { DashboardPageItem } from '../components/DashboardPageTabs';
import type { LayoutItem, WidgetInstance } from '../stores/useDashboardStore';
import type { DashboardViewerMeta } from '../components/viewer/DashboardViewerShell';
import { dashboardConfigFilters, normalizeDashboardFilters } from '../utils/normalizeDashboardFilters';

export type DashboardViewerMode = 'auth' | 'embed';

export type UseDashboardViewerStateOptions = {
  mode: DashboardViewerMode;
  embedToken?: string;
  /** Auth/shared mode: sync ?page= and ?filters= to this path */
  urlSyncBasePath?: string;
  initialAutoRefreshMinutes?: number;
  onReady?: (info: { widgetCount: number }) => void;
  onError?: (message: string) => void;
  onResize?: (heightPx: number) => void;
};

/**
 * Read-only dashboard viewer state shared by /shared/dashboards and /embed/dashboard.
 * Auth mode loads charts via API; embed mode uses the embed payload then batch refresh.
 */
function paletteFromConfig(cfg: object): string | undefined {
  const palette = (cfg as { default_color_palette?: unknown }).default_color_palette;
  return typeof palette === 'string' ? palette : undefined;
}

export function useDashboardViewerState(
  dashboardId: string,
  options: UseDashboardViewerStateOptions,
) {
  const {
    mode,
    embedToken: embedTokenOption,
    urlSyncBasePath,
    initialAutoRefreshMinutes,
    onReady,
    onError,
    onResize,
  } = options;

  const t = useTranslations('dashboard_viewer');
  const td = useTranslations('dashboards');
  const router = useRouter();
  const searchParams = useSearchParams();
  const pageIdParam = searchParams?.get('page') || searchParams?.get('page_id') || '';
  const filtersParam = searchParams?.get('filters') || '';
  const parametersParam = searchParams?.get('params') || '';
  const embedToken = embedTokenOption || searchParams?.get('token') || '';
  const accessOpts = useMemo(() => (embedToken ? { embedToken } : undefined), [embedToken]);

  const [meta, setMeta] = useState<DashboardViewerMeta | null>(null);
  const [widgets, setWidgets] = useState<WidgetInstance[]>([]);
  const [layout, setLayout] = useState<LayoutItem[]>([]);
  const [globalFilters, setGlobalFilters] = useState<DashboardFilter[]>([]);
  const [pageFilters, setPageFilters] = useState<DashboardFilter[]>([]);
  const [runtimeFilters, setRuntimeFilters] = useState<RuntimeFilter[]>([]);
  const [parameters, setParameters] = useState<DashboardParameter[]>([]);
  const [parameterValues, setParameterValues] = useState<ParameterValues>(() => decodeParametersParam(parametersParam));
  const parameterValuesRef = useRef(parameterValues);
  const [pages, setPages] = useState<DashboardPageItem[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(pageIdParam || null);
  const [defaultPageId, setDefaultPageId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);
  const [autoRefreshMinutes, setAutoRefreshMinutes] = useState(
    initialAutoRefreshMinutes ?? (mode === 'embed' ? 0 : DEFAULT_AUTO_REFRESH_MINUTES),
  );

  const prevFiltersRef = useRef<RuntimeFilter[]>([]);
  const initialFetchDoneRef = useRef(false);
  const skipPageDefaultsRef = useRef(Boolean(filtersParam));

  const combinedFiltersConfig = useMemo(
    () => mergeFilterConfigs(globalFilters, pageFilters, { markPageAsNonGlobal: true }),
    [globalFilters, pageFilters],
  );

  const pageFilterFields = useMemo(
    () => pageFilters.map((f) => f.field).filter(Boolean),
    [pageFilters],
  );

  useEffect(() => {
    if (!filtersParam) return;
    try {
      const parsed = JSON.parse(decodeURIComponent(filtersParam));
      if (Array.isArray(parsed)) setRuntimeFilters(parsed);
    } catch {
      /* ignore */
    }
  }, [filtersParam]);

  const executeWidget = useCallback(
    async (widget: WidgetInstance) => {
      if (!isDataWidget(widget) || !dashboardId) return;

      setWidgets((prev) =>
        prev.map((w) => (w.id === widget.id ? { ...w, isLoading: true, error: null } : w)),
      );

      try {
        const { chartData, chartOptions } = await fetchWidgetChartData({
          dashboardId,
          widget,
          runtimeFilters,
          filterConfigs: combinedFiltersConfig,
          accessOpts,
          parameters: parameterValuesRef.current,
        });
        setWidgets((prev) =>
          prev.map((w) =>
            w.id === widget.id
              ? {
                  ...w,
                  chartData,
                  chartOptions: chartOptions
                    ? { ...(w.chartOptions || {}), ...chartOptions }
                    : w.chartOptions,
                  isLoading: false,
                  error: null,
                }
              : w,
          ),
        );
        setLastRefreshedAt(new Date());
      } catch (err) {
        // Keep the reason: the widget card turns it into "no access" / "couldn't load" / etc.
        const reason = err instanceof Error && err.message ? err.message : t('data_unavailable');
        setWidgets((prev) =>
          prev.map((w) =>
            w.id === widget.id ? { ...w, isLoading: false, error: reason } : w,
          ),
        );
      }
    },
    [dashboardId, runtimeFilters, combinedFiltersConfig, t, accessOpts],
  );

  const executeWidgetsBatch = useCallback(
    async (targetWidgets: WidgetInstance[]) => {
      const dataWidgets = targetWidgets.filter(isDataWidget);
      if (!dataWidgets.length || !dashboardId) return;

      setWidgets((prev) =>
        prev.map((w) =>
          dataWidgets.some((tw) => tw.id === w.id) ? { ...w, isLoading: true, error: null } : w,
        ),
      );

      try {
        const batch = await refreshWidgetsBatchData({
          dashboardId,
          widgets: dataWidgets,
          runtimeFilters,
          filterConfigs: combinedFiltersConfig,
          accessOpts,
          parameters: parameterValuesRef.current,
        });

        setWidgets((prev) =>
          prev.map((w) => {
            const result = batch.results.find((r) => r.widget_id === w.id);
            if (!result) return w;
            if (!result.success) {
              return { ...w, isLoading: false, error: result.error || t('data_unavailable') };
            }
            return {
              ...w,
              chartData: partitionSeriesData(result.data!, w),
              unappliedFilters: result.unapplied_filters,
              isLoading: false,
              error: null,
            };
          }),
        );
        setLastRefreshedAt(new Date());
      } catch {
        await runWithConcurrency(dataWidgets, (w) => executeWidget(w));
      }
    },
    [dashboardId, runtimeFilters, combinedFiltersConfig, t, executeWidget, accessOpts],
  );

  const loadPages = useCallback(async () => {
    if (!dashboardId) return [];
    try {
      const pageList = await chartService.listPages(dashboardId, accessOpts);
      const normalized: DashboardPageItem[] = pageList.map(
        (p: { id: string; name: string; filters?: DashboardFilter[] }) => ({
          id: String(p.id),
          name: p.name,
          filters: normalizeDashboardFilters(p.filters),
        }),
      );
      setPages(normalized);
      if (normalized[0]?.id) {
        setDefaultPageId((prev) => prev ?? String(normalized[0].id));
      }
      return normalized;
    } catch {
      setPages([]);
      return [];
    }
  }, [dashboardId, accessOpts]);

  const loadAuthDashboard = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [charts, dashInfo, pageList, branding] = await Promise.all([
        chartService.listCharts(dashboardId, accessOpts).catch(() => {
          throw new Error(t('load_content_failed'));
        }),
        chartService.getDashboard(dashboardId, accessOpts).catch(() => null),
        loadPages(),
        chartService.getDashboardBranding(dashboardId, accessOpts).catch(() => null),
      ]);

      try {
        if (!dashInfo) throw new Error(t('load_failed'));
        const cfg = dashInfo.config || {};
        const filterSourceChart = charts.find(
          (chart) => chart.dataSourceId,
        ) as Record<string, unknown> | undefined;
        const filterSourceQuery =
          (filterSourceChart?.chartQuery as Record<string, unknown> | undefined) || {};
        const filterDataContext = {
          dataSourceId: filterSourceChart?.dataSourceId as string | undefined,
          tableName: filterSourceQuery.tableName as string | undefined,
          widgets: charts as Array<{ dataSourceId?: string; chartQuery?: Record<string, unknown> }>,
        };
        const execMeta = executiveMetaFromConfig(cfg);
        setMeta({
          id: dashboardId,
          title: dashInfo.title || t('default_title'),
          description: dashInfo.description || '',
          keyInsight: execMeta.keyInsight,
          storyArc: execMeta.storyArc,
          colorPalette: paletteFromConfig(cfg),
          navigation: navigationFromConfig(cfg),
          brand: branding?.logo_url || branding?.name ? { name: branding?.name ?? undefined, logoUrl: branding?.logo_url ?? undefined } : undefined,
        });
        const gf = dashboardConfigFilters(cfg, filterDataContext);
        setGlobalFilters(gf);
        setParameters(readParameters(cfg));

        if (!filtersParam) {
          const defaults = await anchorRelativeDateDefaults(gf, buildDefaultRuntimeFilters(gf), (f) =>
            f.dataSourceId
              ? chartService
                  .getFilterFieldStats(dashboardId, f.field, String(f.dataSourceId), { tableName: f.tableName, ...accessOpts })
                  .then((r) => (r.max != null ? String(r.max) : null))
              : Promise.resolve(null),
          );
          if (defaults.length) {
            setRuntimeFilters(defaults);
            prevFiltersRef.current = defaults;
          }
        }

        const defaultPage = String(cfg.default_page_id || pageList[0]?.id || '');
        setDefaultPageId(defaultPage || null);
        if (!pageIdParam && defaultPage) setActivePageId(defaultPage);
      } catch {
        setMeta({ id: dashboardId, title: t('default_title'), description: '' });
      }

      const initialWidgets: WidgetInstance[] = charts.map((chart) => ({
        id: `widget-${chart.id}`,
        chartId: chart.id as string,
        dataSourceId: chart.dataSourceId as string | undefined,
        title: (chart.title as string) || '',
        chartType: chart.chartType as WidgetInstance['chartType'],
        chartQuery: chart.chartQuery as WidgetInstance['chartQuery'],
        chartOptions: chart.chartOptions as WidgetInstance['chartOptions'],
        chartData: undefined,
        isLoading: isDataWidget({
          chartType: chart.chartType as string,
          chartId: chart.id as string,
          dataSourceId: chart.dataSourceId as string,
        }),
        error: null,
      }));

      const initialLayout: LayoutItem[] = charts.map((chart) => {
        const chartLayout = (chart.layout || {}) as Record<string, unknown>;
        return {
          i: `widget-${chart.id}`,
          x: (chartLayout.x as number) ?? 0,
          y: (chartLayout.y as number) ?? 0,
          w: (chartLayout.w as number) ?? 4,
          h: (chartLayout.h as number) ?? 5,
          ...(chartLayout.page_id ? { pageId: String(chartLayout.page_id) } : {}),
        };
      });

      setWidgets(initialWidgets);
      setLayout(initialLayout);
      initialFetchDoneRef.current = true;
      setLastRefreshedAt(new Date());
      onReady?.({ widgetCount: initialWidgets.length });
      void executeWidgetsBatch(initialWidgets.filter((w) => w.isLoading));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('load_failed');
      setError(msg);
      onError?.(msg);
    } finally {
      setIsLoading(false);
    }
  }, [
    dashboardId,
    accessOpts,
    t,
    filtersParam,
    pageIdParam,
    loadPages,
    executeWidgetsBatch,
    onReady,
    onError,
  ]);

  const loadEmbedDashboard = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await fetchEmbedDashboardPayload(dashboardId, {
        token: embedToken || undefined,
        parameters: parameterValuesRef.current,
      });
      const cfg = data.config || {};
      setParameters(readParameters({ parameters: data.parameters }));
      const gf = dashboardConfigFilters({ ...cfg, global_filters: data.global_filters || cfg.global_filters });
      setGlobalFilters(gf);
      const execMeta = executiveMetaFromConfig(cfg);
      setMeta({
        id: dashboardId,
        title: data.name || t('default_title'),
        description: data.description || '',
        keyInsight: execMeta.keyInsight,
        storyArc: execMeta.storyArc,
          colorPalette: paletteFromConfig(cfg),
          navigation: navigationFromConfig(cfg),
      });

      const normalized = (data.widgets || []).map((w) => normalizeEmbedWidget(w, t('data_unavailable')));
      setWidgets(normalized);
      setLayout(mapEmbedLayout(data.layout || []));

      const defaultPage = cfg.default_page_id ? String(cfg.default_page_id) : null;
      if (defaultPage) setDefaultPageId(defaultPage);
      if (!pageIdParam && defaultPage) setActivePageId(defaultPage);

      if (!filtersParam && gf.length) {
        const defaults = await anchorRelativeDateDefaults(gf, buildDefaultRuntimeFilters(gf), (f) =>
          f.dataSourceId
            ? chartService
                .getFilterFieldStats(dashboardId, f.field, String(f.dataSourceId), {
                  tableName: f.tableName,
                  embedToken: embedToken || undefined,
                })
                .then((r) => (r.max != null ? String(r.max) : null))
            : Promise.resolve(null),
        );
        if (defaults.length) {
          setRuntimeFilters(defaults);
          prevFiltersRef.current = defaults;
        }
      }

      await loadPages();
      initialFetchDoneRef.current = true;
      setLastRefreshedAt(new Date());
      onReady?.({ widgetCount: normalized.length });

      const needsRefresh = normalized.filter(
        (w) => isDataWidget(w) && !w.chartData && !w.error,
      );
      if (needsRefresh.length) void executeWidgetsBatch(needsRefresh);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('load_failed');
      setError(msg);
      onError?.(msg);
    } finally {
      setIsLoading(false);
    }
  }, [
    dashboardId,
    embedToken,
    t,
    filtersParam,
    pageIdParam,
    loadPages,
    executeWidgetsBatch,
    onReady,
    onError,
  ]);

  useEffect(() => {
    if (!dashboardId) return;
    initialFetchDoneRef.current = false;
    prevFiltersRef.current = [];
    if (mode === 'auth') void loadAuthDashboard();
    else void loadEmbedDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when dashboard or access token changes
  }, [dashboardId, mode, embedToken]);

  useEffect(() => {
    if (pageIdParam) setActivePageId(pageIdParam);
  }, [pageIdParam]);

  useEffect(() => {
    const page = pages.find((p) => p.id === activePageId);
    setPageFilters(page?.filters || []);
  }, [activePageId, pages]);

  useEffect(() => {
    if (mode !== 'embed') return;
    if (skipPageDefaultsRef.current || !pages.length) return;
    const page = pages.find((p) => p.id === activePageId);
    const defaults = mergeFilterDefaults(globalFilters, page?.filters || []);
    if (defaults.length) setRuntimeFilters(defaults);
  }, [mode, activePageId, pages, globalFilters]);

  const visibleWidgets = useMemo(
    () => filterVisibleWidgets(widgets, layout, activePageId, pages, defaultPageId),
    [widgets, layout, activePageId, pages, defaultPageId],
  );

  const visibleLayout = useMemo(
    () => filterVisibleLayout(layout, visibleWidgets),
    [layout, visibleWidgets],
  );

  useEffect(() => {
    if (!initialFetchDoneRef.current || !widgets.length) return;
    const prevJson = JSON.stringify(prevFiltersRef.current);
    const nextJson = JSON.stringify(runtimeFilters);
    if (prevJson === nextJson) return;

    const prev = prevFiltersRef.current;
    prevFiltersRef.current = runtimeFilters;
    if (prev.length === 0 && runtimeFilters.length === 0) return;

    // Union of prev+next fields — not just next — so a filter that was fully
    // removed (present in prev, absent from runtimeFilters) still counts as
    // "changed" and triggers a refetch of the widgets that had been narrowed
    // by it. Mirrors useDashboardChartRefresh.ts's refreshAffected, which
    // this hook duplicates for the standalone/embedded viewer.
    const changedFieldSet = new Set([
      ...prev.map((f) => f.field),
      ...runtimeFilters.map((f) => f.field),
    ]);
    const changedFields = Array.from(changedFieldSet).filter((field) => {
      const old = prev.filter((p) => p.field === field).map((p) => ({ operator: p.operator, value: p.value }));
      const current = runtimeFilters
        .filter((p) => p.field === field)
        .map((p) => ({ operator: p.operator, value: p.value }));
      return JSON.stringify(old) !== JSON.stringify(current);
    });

    const affected = getAffectedWidgetIds(
      widgets,
      runtimeFilters,
      combinedFiltersConfig,
      changedFields.length ? changedFields : undefined,
    )
      .map((id) => widgets.find((x) => x.id === id))
      .filter((w): w is WidgetInstance => !!w);

    if (affected.length) void executeWidgetsBatch(affected);
  }, [runtimeFilters, combinedFiltersConfig, widgets, executeWidgetsBatch]);

  const pageFiltersKey = JSON.stringify(pageFilters);
  useEffect(() => {
    if (!initialFetchDoneRef.current) return;
    const missing = visibleWidgets.filter(
      (w) => isDataWidget(w) && !w.chartData && !w.isLoading && !w.error,
    );
    if (missing.length) void executeWidgetsBatch(missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch when page filters or visible set changes
  }, [activePageId, pageFiltersKey, visibleWidgets.length, executeWidgetsBatch]);

  useEffect(() => {
    if (mode !== 'embed' || isLoading || !meta || !onResize) return;
    const maxY = visibleLayout.reduce((acc, l) => Math.max(acc, (l.y || 0) + (l.h || 5)), 0);
    onResize(Math.max(480, 120 + maxY * 42));
  }, [mode, isLoading, meta, visibleLayout, onResize]);

  const syncUrl = useCallback(
    (nextPageId: string | null, filters: RuntimeFilter[], picked?: ParameterValues) => {
      if (!urlSyncBasePath) return;
      const params = new URLSearchParams(searchParams?.toString() || '');
      params.set('id', dashboardId);
      if (nextPageId) params.set('page', nextPageId);
      else params.delete('page');
      if (filters.length) params.set('filters', encodeURIComponent(JSON.stringify(filters)));
      else params.delete('filters');
      const encodedParameters = encodeParametersParam(parameters, picked ?? parameterValuesRef.current);
      if (encodedParameters) params.set('params', encodedParameters);
      else params.delete('params');
      router.replace(`${urlSyncBasePath}?${params.toString()}`, { scroll: false });
    },
    [dashboardId, router, searchParams, urlSyncBasePath, parameters],
  );

  const postEmbedNavigate = useCallback((filters: RuntimeFilter[]) => {
    if (typeof window === 'undefined' || window.parent === window) return;
    window.parent.postMessage({ source: 'aicser-embed', type: 'navigate', payload: { filters } }, '*');
  }, []);

  const handleRuntimeChange = useCallback(
    (filters: RuntimeFilter[]) => {
      setRuntimeFilters(filters);
      syncUrl(activePageId, filters);
      postEmbedNavigate(filters);
    },
    [activePageId, syncUrl, postEmbedNavigate],
  );

  const handleCrossFilter = useDashboardCrossFilter(runtimeFilters, handleRuntimeChange);

  const shownParameterValues = useMemo(
    () => effectiveParameterValues(parameters, parameterValues),
    [parameters, parameterValues],
  );

  /** A new value reruns the widgets that use it (every data widget where the SQL isn't known, as in embeds). */
  const handleParameterChange = useCallback(
    (id: string, values: Array<string | number>) => {
      const next = { ...parameterValuesRef.current, [id]: values };
      parameterValuesRef.current = next;
      setParameterValues(next);
      syncUrl(activePageId, runtimeFilters, next);
      const targets = widgets.filter((w) => {
        if (!isDataWidget(w)) return false;
        const ids = widgetParameterIds(w.chartOptions);
        return mode === 'embed' ? true : ids.includes(id);
      });
      if (targets.length) void executeWidgetsBatch(targets);
    },
    [activePageId, runtimeFilters, syncUrl, widgets, mode, executeWidgetsBatch],
  );

  const viewRefreshRef = useRef(false);

  /** What a saved view keeps of the screen now, and putting one back. */
  const currentViewState = useCallback(
    (): DashboardViewState => ({
      parameters: parameterValuesRef.current,
      filters: runtimeFilters,
      ...(activePageId ? { page_id: activePageId } : {}),
    }),
    [runtimeFilters, activePageId],
  );

  const applyViewState = useCallback(
    (view: DashboardViewState) => {
      const picked = view.parameters ?? {};
      parameterValuesRef.current = picked;
      setParameterValues(picked);
      const filters = (view.filters ?? []) as RuntimeFilter[];
      const page = view.page_id && pages.some((p) => p.id === view.page_id) ? view.page_id : activePageId;
      setRuntimeFilters(filters);
      if (page !== activePageId) setActivePageId(page);
      syncUrl(page, filters, picked);
      // Every widget reruns once the new filters are in place (parameters reach widgets filters don't).
      viewRefreshRef.current = true;
    },
    [pages, activePageId, syncUrl],
  );

  useEffect(() => {
    if (!viewRefreshRef.current) return;
    viewRefreshRef.current = false;
    void executeWidgetsBatch(widgets.filter(isDataWidget));
  }, [executeWidgetsBatch, widgets, parameterValues]);

  const loadParameterOptions = useCallback(
    (id: string) => chartService.getParameterOptions(dashboardId, id, accessOpts),
    [dashboardId, accessOpts],
  );

  const handlePageSelect = useCallback(
    (nextPageId: string) => {
      skipPageDefaultsRef.current = false;
      setActivePageId(nextPageId);
      syncUrl(nextPageId, runtimeFilters);
    },
    [runtimeFilters, syncUrl],
  );

  const handleRetryWidget = useCallback(
    (widgetId: string) => {
      const w = widgets.find((x) => x.id === widgetId);
      if (w) void executeWidget(w);
    },
    [widgets, executeWidget],
  );

  const handleManualRefresh = useCallback(() => {
    setRefreshing(true);
    const targets = visibleWidgets.filter(isDataWidget);
    void executeWidgetsBatch(targets).finally(() => setRefreshing(false));
  }, [visibleWidgets, executeWidgetsBatch]);

  useEffect(() => {
    if (!autoRefreshMinutes) return;
    const ms = autoRefreshMinutes * 60 * 1000;
    const id = window.setInterval(() => handleManualRefresh(), ms);
    return () => window.clearInterval(id);
  }, [autoRefreshMinutes, handleManualRefresh]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const staleMs = autoRefreshMinutes * 60 * 1000;
      if (!autoRefreshMinutes || !lastRefreshedAt || Date.now() - lastRefreshedAt.getTime() >= staleMs) {
        handleManualRefresh();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [autoRefreshMinutes, lastRefreshedAt, handleManualRefresh]);

  const lastRefreshedLabel = formatLastRefreshed(lastRefreshedAt, (key, values) => td(key, values));

  const fetchFilterOptions = useCallback(
    (
      field: string,
      dataSourceId: string,
      ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string },
    ) => {
      const filterDef = combinedFiltersConfig.find((f) => f.field === field);
      return chartService
        .getFilterOptions(dashboardId, field, dataSourceId, {
          embedToken: accessOpts?.embedToken,
          tableName: ctx?.tableName || filterDef?.tableName,
          runtimeFilters: ctx?.runtimeFilters ?? runtimeFilters,
          excludeField: ctx?.excludeField || field,
        })
        .then((r) => (Array.isArray(r?.values) ? r.values : []));
    },
    [dashboardId, combinedFiltersConfig, runtimeFilters, accessOpts],
  );

  const fetchFilterFieldStats = useCallback(
    (
      field: string,
      dataSourceId: string,
      ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string },
    ) => {
      const filterDef = combinedFiltersConfig.find((f) => f.field === field);
      return chartService.getFilterFieldStats(dashboardId, field, dataSourceId, {
        embedToken: accessOpts?.embedToken,
        tableName: ctx?.tableName || filterDef?.tableName,
        runtimeFilters: ctx?.runtimeFilters ?? runtimeFilters,
      });
    },
    [dashboardId, combinedFiltersConfig, runtimeFilters, accessOpts],
  );

  return {
    meta,
    pages,
    activePageId,
    defaultPageId,
    widgets,
    layout,
    combinedFiltersConfig,
    pageFilterFields,
    runtimeFilters,
    parameters,
    parameterValues: shownParameterValues,
    handleParameterChange,
    loadParameterOptions,
    currentViewState,
    applyViewState,
    viewsReady: !isLoading && Boolean(meta),
    initialViewId: searchParams?.get('view') || null,
    openDefaultView: !searchParams?.get('view') && !filtersParam && !parametersParam,
    visibleWidgets,
    visibleLayout,
    isLoading,
    refreshing,
    error,
    handlePageSelect,
    handleRuntimeChange,
    handleCrossFilter,
    handleRetryWidget,
    handleManualRefresh,
    fetchFilterOptions,
    fetchFilterFieldStats,
    autoRefreshMinutes,
    setAutoRefreshMinutes,
    lastRefreshedLabel,
  };
}

export default useDashboardViewerState;
