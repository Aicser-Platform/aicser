'use client';

import { anchorRelativeDateDefaults } from '../utils/anchorDateDefaults';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { useDashboardStore } from '../stores/useDashboardStore';
import { useDashboardCrossFilter } from './useDashboardCrossFilter';
import { chartService } from '../services/chartService';
import { buildDefaultRuntimeFilters } from '../utils/filterOperators';
import { mergeFilterDefaults } from '../utils/filterConfigMerge';
import { detectFilterFieldConflicts } from '../utils/filterConflicts';
import { filterVisibleLayout, filterVisibleWidgets } from '../utils/dashboardViewerScope';
import { useDashboardChartRefresh } from './useDashboardChartRefresh';
import {
  enrichFiltersWithTableNames,
  type DataSourceWithSchema,
  type SchemaTable,
} from '../utils/filterSchemaColumns';
import { useDataSources } from '@/hooks/useDataSources';
import { useDashboardRefresh } from './useDashboardRefresh';
import { isDataWidget } from '../utils/dashboardRefresh';
import { decodeDrillStateParam, encodeDrillStateParam, getDrillPath, getInteractionMode } from '../utils/drillDownHelpers';
import { dashboardConfigFilters, normalizeDashboardFilters } from '../utils/normalizeDashboardFilters';
import type {
  DashboardFilter,
  DashboardParameter,
  DashboardSavedView,
  DashboardViewState,
  ParameterValues,
} from '@/types/dashboard';
import {
  decodeParametersParam,
  effectiveParameterValues,
  encodeParametersParam,
  readParameters,
  widgetParameterIds,
} from '../utils/dashboardParameters';
import type { DashboardPageItem } from '../components/DashboardPageTabs';

const isEnterpriseEdition = ['enterprise', 'ee'].includes(
  (process.env.NEXT_PUBLIC_EDITION || '').toLowerCase()
);

export function useDashboardFilterContext(projectId?: string | number | null) {
  const t = useTranslations('dashboards');
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeDashboardId = useDashboardStore((s) => s.activeDashboardId);
  const widgets = useDashboardStore((s) => s.widgets);
  const layout = useDashboardStore((s) => s.layout);
  const runtimeFilters = useDashboardStore((s) => s.runtimeFilters);
  const setRuntimeFilters = useDashboardStore((s) => s.setRuntimeFilters);
  const globalFiltersConfig = useDashboardStore((s) => s.globalFiltersConfig);
  const setGlobalFiltersConfig = useDashboardStore((s) => s.setGlobalFiltersConfig);
  const pageFiltersConfig = useDashboardStore((s) => s.pageFiltersConfig);
  const setPageFiltersConfig = useDashboardStore((s) => s.setPageFiltersConfig);
  const refreshAllChartData = useDashboardStore((s) => s.refreshAllChartData);
  const updatePageLayout = useDashboardStore((s) => s.updatePageLayout);
  const updateChartLayout = useDashboardStore((s) => s.updateChartLayout);
  const moveWidgetToPage = useDashboardStore((s) => s.moveWidgetToPage);
  const widgetDrillState = useDashboardStore((s) => s.widgetDrillState);
  const parameterValues = useDashboardStore((s) => s.parameterValues);
  const setParameterValues = useDashboardStore((s) => s.setParameterValues);
  const [parametersConfig, setParametersConfig] = useState<DashboardParameter[]>([]);
  // The saved view on screen (kept in the address until the reader changes something).
  const [appliedViewId, setAppliedViewId] = useState<string | null>(null);
  // Read by the views menu once per dashboard, when it opens.
  const initialViewId = searchParams?.get('view') || null;
  const openDefaultView = !searchParams?.get('view') && !searchParams?.get('filters') && !searchParams?.get('params');
  const setWidgetDrillState = useDashboardStore((s) => s.setWidgetDrillState);

  const [filtersPanelOpen, setFiltersPanelOpenState] = useState(false);
  const [filtersEditorOpen, setFiltersEditorOpen] = useState(false);
  const [pageFiltersEditorOpen, setPageFiltersEditorOpen] = useState(false);
  // The dashboard's filters could not be read: the page says so with a retry instead of showing none.
  const [filtersFailed, setFiltersFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const retryFilters = useCallback(() => setLoadAttempt((n) => n + 1), []);
  const [pages, setPages] = useState<DashboardPageItem[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const defaultPageIdRef = useRef<string | null>(null);
  const initialLoadDoneRef = useRef(false);
  const [initialLoadDone, setInitialLoadDone] = useState(false);
  const skipPageDefaultsRef = useRef(false);
  const prevFiltersRef = useRef<typeof runtimeFilters>([]);
  const prevPageIdRef = useRef<string | null>(null);

  const { dataSources } = useDataSources(
    isEnterpriseEdition && projectId != null ? String(projectId) : undefined
  );

  const refreshVisibleCharts = useCallback(
    (widgetIds?: string[]) => {
      return refreshAllChartData(widgetIds);
    },
    [refreshAllChartData]
  );

  const panelPrefKey = useMemo(
    () => (activeDashboardId ? `aiser_dashboard_filters_panel_${activeDashboardId}` : null),
    [activeDashboardId],
  );

  const setFiltersPanelOpen = useCallback(
    (open: boolean) => {
      setFiltersPanelOpenState(open);
      if (!panelPrefKey || typeof window === 'undefined') return;
      try {
        sessionStorage.setItem(panelPrefKey, open ? '1' : '0');
      } catch {
        /* ignore */
      }
    },
    [panelPrefKey],
  );

  useEffect(() => {
    setParameterValues(decodeParametersParam(activeDashboardId ? searchParams?.get('params') : null));
    if (!activeDashboardId) {
      setParametersConfig([]);
      setGlobalFiltersConfig([]);
      setPageFiltersConfig([]);
      setPages([]);
      setActivePageId(null);
      initialLoadDoneRef.current = false;
      setInitialLoadDone(false);
      skipPageDefaultsRef.current = false;
      prevFiltersRef.current = [];
      prevPageIdRef.current = null;
      return;
    }

    initialLoadDoneRef.current = false;
    setInitialLoadDone(false);
    skipPageDefaultsRef.current = false;
    prevFiltersRef.current = [];
    // Clear page state immediately so a stale page UUID from another dashboard
    // cannot hide widgets (unassigned layout only shows on the default page).
    setPages([]);
    setActivePageId(null);
    defaultPageIdRef.current = null;
    prevPageIdRef.current = null;
    const urlPage = searchParams?.get('page') || searchParams?.get('page_id');
    const urlFilters = searchParams?.get('filters');
    const urlDrill = searchParams?.get('drill');
    if (urlDrill) {
      const decoded = decodeDrillStateParam(urlDrill);
      Object.entries(decoded).forEach(([widgetId, state]) => {
        setWidgetDrillState(widgetId, state);
      });
    }

    let cancelled = false;
    setFiltersFailed(false);
    const load = async () => {
      try {
        const [dash, charts] = await Promise.all([
          chartService.getDashboard(activeDashboardId),
          chartService.listCharts(activeDashboardId).catch(() => []),
        ]);
        if (cancelled) return;

        useDashboardStore.getState().setDashboardDescription(
          activeDashboardId,
          (dash as { description?: string }).description || ''
        );

        if (dash?.config && typeof dash.config === 'object') {
          useDashboardStore.setState((s) => ({
            dashboards: s.dashboards.map((d) =>
              d.id === activeDashboardId ? { ...d, config: dash.config as Record<string, unknown> } : d,
            ),
          }));
        }

        // Fetched directly (not read from useDashboardStore.getState().widgets) —
        // that store state is populated by the separate, independently-triggered
        // loadDashboardById action, and reading it here raced against that action:
        // whichever of the two concurrent loads (this effect's getDashboard, or
        // loadDashboardById's own getDashboard+listCharts) resolved first would see
        // an empty/stale widgets array, so AI-generated global filters could lose
        // their dataSourceId inference (resolveFieldContext falls through to
        // undefined) purely based on network timing.
        const allWidgets = (charts || []) as Array<{ dataSourceId?: string; chartQuery?: Record<string, unknown> }>;
        const filterSourceWidget = allWidgets.find((widget) => widget.dataSourceId);
        const filterDataContext = {
          dataSourceId: filterSourceWidget?.dataSourceId,
          tableName: filterSourceWidget?.chartQuery?.tableName as string | undefined,
          widgets: allWidgets,
        };
        // The AI's filters are saved with the dashboard when it is made (server), like any other.
        const cfgFilters = dashboardConfigFilters(dash?.config, filterDataContext);


        setGlobalFiltersConfig(cfgFilters);
        const cfgParameters = readParameters(dash?.config);
        setParametersConfig(cfgParameters);
        let initialPanelOpen = false;
        if (typeof window !== 'undefined' && panelPrefKey) {
          try {
            const persisted = sessionStorage.getItem(panelPrefKey);
            if (persisted === '1') initialPanelOpen = true;
            else if (persisted === '0') initialPanelOpen = false;
            else initialPanelOpen = cfgFilters.length + cfgParameters.length > 0;
          } catch {
            initialPanelOpen = cfgFilters.length + cfgParameters.length > 0;
          }
        } else {
          initialPanelOpen = cfgFilters.length + cfgParameters.length > 0;
        }
        setFiltersPanelOpenState(initialPanelOpen);

        let pageList: DashboardPageItem[] = [];
        let resolvedPageId: string | null = null;
        try {
          const rawPages = await chartService.listPages(activeDashboardId);
          if (cancelled) return;
          pageList = rawPages.map((p: { id: string; name: string; filters?: DashboardFilter[] }) => ({
            id: String(p.id),
            name: p.name,
            filters: normalizeDashboardFilters(p.filters, filterDataContext),
          }));

          if (pageList.length === 0) {
            const created = await chartService.createPage(activeDashboardId, 'Page 1');
            if (cancelled) return;
            pageList = [
              {
                id: String(created.id),
                name: created.name || 'Page 1',
                filters: normalizeDashboardFilters(created.filters, filterDataContext),
              },
            ];
            await chartService.setDefaultPage(activeDashboardId, pageList[0].id);
          }

          setPages(pageList);
          const defaultPage = String(dash?.config?.default_page_id || pageList[0]?.id || '');
          defaultPageIdRef.current = defaultPage || null;
          const urlPageValid =
            urlPage && pageList.some((p) => String(p.id) === String(urlPage))
              ? String(urlPage)
              : null;
          const nextPageId = urlPageValid || defaultPage || null;
          resolvedPageId = nextPageId;
          setActivePageId(nextPageId);
          const activePage = pageList.find((p) => p.id === nextPageId);
          setPageFiltersConfig(activePage?.filters || []);
        } catch {
          setPages([]);
          setActivePageId(null);
        }

        if (urlFilters) {
          try {
            const parsed = JSON.parse(decodeURIComponent(urlFilters));
            if (Array.isArray(parsed)) {
              setRuntimeFilters(parsed);
              prevFiltersRef.current = parsed;
              skipPageDefaultsRef.current = true;
            }
          } catch {
            /* ignore */
          }
        } else {
          const activePage = pageList.find((p) => p.id === (resolvedPageId || defaultPageIdRef.current));
          const defaults = await anchorRelativeDateDefaults(
            [...cfgFilters, ...(activePage?.filters || [])],
            mergeFilterDefaults(cfgFilters, activePage?.filters || []),
            (f) =>
              f.dataSourceId
                ? chartService
                    .getFilterFieldStats(String(activeDashboardId), f.field, String(f.dataSourceId), { tableName: f.tableName })
                    .then((r) => (r.max != null ? String(r.max) : null))
                : Promise.resolve(null),
          );
          if (cancelled) return;
          if (defaults.length) {
            setRuntimeFilters(defaults);
            prevFiltersRef.current = defaults;
          }
        }
        initialLoadDoneRef.current = true;
        setInitialLoadDone(true);
        prevPageIdRef.current = resolvedPageId;
      } catch {
        if (!cancelled) {
          setGlobalFiltersConfig([]);
          setPages([]);
          setFiltersFailed(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeDashboardId, panelPrefKey, setRuntimeFilters, setGlobalFiltersConfig, setPageFiltersConfig, refreshVisibleCharts, loadAttempt]);

  // External URL page changes (browser back/forward) without reloading dashboard config.
  const urlPageParam = searchParams?.get('page') || searchParams?.get('page_id') || null;
  useEffect(() => {
    if (!initialLoadDoneRef.current || !urlPageParam || urlPageParam === activePageId) return;
    if (pages.some((p) => p.id === urlPageParam)) {
      setActivePageId(urlPageParam);
    }
  }, [urlPageParam, activePageId, pages]);

  useEffect(() => {
    if (!activePageId) {
      setPageFiltersConfig([]);
      return;
    }
    const page = pages.find((p) => p.id === activePageId);
    setPageFiltersConfig(page?.filters || []);

    if (!initialLoadDoneRef.current || skipPageDefaultsRef.current) return;

    const pageDefaults = buildDefaultRuntimeFilters(page?.filters || []);
    if (!pageDefaults.length) return;

    const prev = useDashboardStore.getState().runtimeFilters;
    const fields = new Set(prev.map((f) => f.field));
    const merged = [...prev];
    pageDefaults.forEach((d) => {
      if (!fields.has(d.field)) merged.push(d);
    });
    if (merged.length !== prev.length) {
      setRuntimeFilters(merged);
    }
  }, [activePageId, pages, setPageFiltersConfig, setRuntimeFilters]);

  const { combinedFiltersConfig } = useDashboardChartRefresh({
    widgets,
    runtimeFilters,
    globalFilters: globalFiltersConfig,
    pageFilters: pageFiltersConfig,
    refreshCharts: refreshVisibleCharts,
    enabled: initialLoadDone,
    resetKey: activeDashboardId,
  });

  useEffect(() => {
    if (!activeDashboardId || typeof window === 'undefined' || !initialLoadDoneRef.current) return;

    const params = new URLSearchParams();
    params.set('id', String(activeDashboardId));
    const pageBelongs =
      activePageId && pages.some((p) => String(p.id) === String(activePageId));
    if (pageBelongs) params.set('page', String(activePageId));
    if (runtimeFilters.length) {
      params.set('filters', encodeURIComponent(JSON.stringify(runtimeFilters)));
    }
    const parametersEncoded = encodeParametersParam(parametersConfig, parameterValues);
    if (parametersEncoded) params.set('params', parametersEncoded);
    if (appliedViewId) params.set('view', appliedViewId);
    const drillEncoded = encodeDrillStateParam(widgetDrillState);
    if (drillEncoded) {
      params.set('drill', drillEncoded);
    }
    const next = params.toString();
    const current = window.location.search.replace(/^\?/, '');
    if (next === current) return;
    router.replace(`?${next}`, { scroll: false });
  }, [activeDashboardId, activePageId, pages, runtimeFilters, widgetDrillState, router, parametersConfig, parameterValues, appliedViewId]);

  // Same scoping rules as the shared viewer: widgets on the active page only,
  // unassigned/stale-page widgets on the default page, empty pages stay empty
  // (no fallback to all widgets — that made new tabs look identical to page 1).
  const pageWidgets = useMemo(
    () => filterVisibleWidgets(widgets, layout, activePageId, pages, defaultPageIdRef.current),
    [widgets, layout, activePageId, pages]
  );
  const pageLayout = useMemo(() => filterVisibleLayout(layout, pageWidgets), [layout, pageWidgets]);

  const getVisibleTargetIds = useCallback(
    () =>
      pageWidgets.filter((w) => isDataWidget(w)).map((w) => w.id),
    [pageWidgets]
  );

  const studioMode = useDashboardStore((s) => s.studioMode);

  const refreshControl = useDashboardRefresh({
    getTargetIds: getVisibleTargetIds,
    refreshWidgets: refreshVisibleCharts,
    studioMode,
    defaultAutoRefreshInView: true,
  });

  const initialRefreshMarkedRef = useRef(false);

  useEffect(() => {
    if (!activeDashboardId) {
      initialRefreshMarkedRef.current = false;
      return;
    }
    initialRefreshMarkedRef.current = false;
  }, [activeDashboardId]);

  useEffect(() => {
    if (!activeDashboardId || initialRefreshMarkedRef.current) return;
    const dataWidgets = pageWidgets.filter((w) => isDataWidget(w));
    if (!dataWidgets.length) {
      refreshControl.noteRefreshComplete();
      initialRefreshMarkedRef.current = true;
      return;
    }
    const settled = dataWidgets.every((w) => !w.isLoading);
    const hasData = dataWidgets.some((w) => w.chartData && !w.error);
    if (settled && hasData) {
      refreshControl.noteRefreshComplete();
      initialRefreshMarkedRef.current = true;
    }
  }, [activeDashboardId, pageWidgets, refreshControl.noteRefreshComplete]);

  useEffect(() => {
    if (!initialLoadDoneRef.current || !activePageId) return;
    if (prevPageIdRef.current === activePageId) return;
    prevPageIdRef.current = activePageId;

    const missing = pageWidgets.filter(
      (w) => isDataWidget(w) && (!w.chartData || w.error) && !w.isLoading
    );
    if (missing.length) {
      void refreshVisibleCharts(missing.map((w) => w.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetch when active page changes
  }, [activePageId]);

  const applyRuntimeFilters = useCallback(
    (filters: typeof runtimeFilters) => {
      prevFiltersRef.current = filters;
      setRuntimeFilters(filters);
    },
    [setRuntimeFilters],
  );

  const handleRuntimeFiltersChange = useCallback(
    (filters: typeof runtimeFilters) => {
      setAppliedViewId(null);
      applyRuntimeFilters(filters);
    },
    [applyRuntimeFilters],
  );

  const shownParameterValues = useMemo(
    () => effectiveParameterValues(parametersConfig, parameterValues),
    [parametersConfig, parameterValues],
  );

  /** A new value refreshes only the widgets whose SQL uses that parameter. */
  const handleParameterChange = useCallback(
    (id: string, values: Array<string | number>) => {
      const next: ParameterValues = { ...useDashboardStore.getState().parameterValues, [id]: values };
      setAppliedViewId(null);
      setParameterValues(next);
      const ids = useDashboardStore
        .getState()
        .widgets.filter((w) => widgetParameterIds(w.chartOptions).includes(id))
        .map((w) => w.id);
      if (ids.length) void refreshVisibleCharts(ids);
    },
    [setParameterValues, refreshVisibleCharts],
  );

  const loadParameterOptions = useCallback(
    (id: string) =>
      activeDashboardId ? chartService.getParameterOptions(String(activeDashboardId), id) : Promise.resolve([]),
    [activeDashboardId],
  );

  /** What a saved view keeps of the screen now. */
  const currentViewState = useCallback((): DashboardViewState => {
    const state = useDashboardStore.getState();
    return {
      parameters: state.parameterValues,
      filters: state.runtimeFilters,
      ...(activePageId ? { page_id: activePageId } : {}),
    };
  }, [activePageId]);

  const applyViewState = useCallback(
    (view: DashboardViewState) => {
      setParameterValues(view.parameters ?? {});
      applyRuntimeFilters((view.filters ?? []) as typeof runtimeFilters);
      if (view.page_id && pages.some((p) => p.id === view.page_id)) setActivePageId(view.page_id);
      const ids = useDashboardStore
        .getState()
        .widgets.filter((w) => widgetParameterIds(w.chartOptions).length > 0)
        .map((w) => w.id);
      if (ids.length) void refreshVisibleCharts(ids);
    },
    [setParameterValues, applyRuntimeFilters, pages, refreshVisibleCharts],
  );

  const handleViewApplied = useCallback((view: DashboardSavedView | null) => setAppliedViewId(view?.id ?? null), []);

  const saveParameters = useCallback(
    async (next: DashboardParameter[]) => {
      if (!activeDashboardId) return;
      await chartService.updateDashboardConfig(activeDashboardId, { parameters: next });
      useDashboardStore.setState((s) => ({
        dashboards: s.dashboards.map((d) =>
          d.id === activeDashboardId ? { ...d, config: { ...(d.config || {}), parameters: next } } : d,
        ),
      }));
      setParametersConfig(readParameters({ parameters: next }));
      const kept = new Set(next.map((p) => p.id));
      const picked = useDashboardStore.getState().parameterValues;
      setParameterValues(Object.fromEntries(Object.entries(picked).filter(([id]) => kept.has(id))));
      if (next.length) setFiltersPanelOpen(true);
      const ids = useDashboardStore
        .getState()
        .widgets.filter((w) => widgetParameterIds(w.chartOptions).length > 0)
        .map((w) => w.id);
      if (ids.length) void refreshVisibleCharts(ids);
    },
    [activeDashboardId, setParameterValues, setFiltersPanelOpen, refreshVisibleCharts],
  );

  const handleCrossFilter = useDashboardCrossFilter(runtimeFilters, handleRuntimeFiltersChange);
  const drillInto = useDashboardStore((s) => s.drillInto);

  const handleDrillThrough = useCallback(
    (widget: (typeof widgets)[number], field: string, value: unknown) => {
      const dt = widget.chartQuery?.drillThrough;
      if (!dt?.targetPageId) return;
      const filterField = dt.filterField || field;
      setActivePageId(String(dt.targetPageId));
      handleCrossFilter(filterField, value);
    },
    [handleCrossFilter, setActivePageId]
  );

  const handleWidgetChartClick = useCallback(
    (widget: (typeof widgets)[number], field: string, value: unknown, shiftKey: boolean) => {
      if (shiftKey) {
        handleCrossFilter(field, value);
        return;
      }
      if (widget.chartQuery?.drillThrough?.targetPageId) {
        handleDrillThrough(widget, field, value);
        return;
      }
      if (getInteractionMode(widget) === 'drill' && getDrillPath(widget).length > 0) {
        void drillInto(widget.id, field, value);
        return;
      }
      handleCrossFilter(field, value);
    },
    [handleCrossFilter, handleDrillThrough, drillInto]
  );

  const saveGlobalFilters = useCallback(
    async (filters: DashboardFilter[]) => {
      if (!activeDashboardId) return;
      await chartService.updateDashboardConfig(activeDashboardId, { global_filters: filters });
      setGlobalFiltersConfig(filters);
      setFiltersPanelOpen(filters.length > 0);
    },
    [activeDashboardId, setGlobalFiltersConfig, t]
  );

  const savePageFilters = useCallback(
    async (filters: DashboardFilter[]) => {
      if (!activeDashboardId || !activePageId) return;
      await chartService.updatePage(activeDashboardId, activePageId, { filters });
      setPages((prev) => prev.map((p) => (p.id === activePageId ? { ...p, filters } : p)));
      setPageFiltersConfig(filters);
      if (filters.length > 0) setFiltersPanelOpen(true);
    },
    [activeDashboardId, activePageId, setPageFiltersConfig, t]
  );

  const dataSourceOptions = useMemo(() => {
    const ids = new Set<string>();
    widgets.forEach((w) => {
      if (w.dataSourceId) ids.add(String(w.dataSourceId));
    });
    dataSources.forEach((ds) => ids.add(String(ds.id)));
    const nameById = new Map(dataSources.map((ds) => [String(ds.id), ds.name || String(ds.id)]));
    return Array.from(ids).map((id) => ({
      value: id,
      label: nameById.get(id) || id.slice(0, 8),
    }));
  }, [widgets, dataSources]);

  const tableOptionsBySource = useMemo(() => {
    const map: Record<string, { value: string; label: string }[]> = {};
    dataSources.forEach((ds) => {
      const schema = (ds as { schema?: { tables?: unknown[] } }).schema;
      const tables = schema?.tables || [];
      map[String(ds.id)] = tables
        .map((tbl) => {
          const name = typeof tbl === 'string' ? tbl : (tbl as { name?: string }).name;
          return name ? { value: name, label: name } : null;
        })
        .filter(Boolean) as { value: string; label: string }[];
    });
    return map;
  }, [dataSources]);

  const widgetScopeOptions = useMemo(
    () =>
      widgets.map((w) => ({
        value: w.id,
        label: w.title?.trim() || w.chartType,
      })),
    [widgets]
  );

  const filterFieldConflicts = useMemo(
    () => detectFilterFieldConflicts(globalFiltersConfig, pageFiltersConfig, widgets),
    [globalFiltersConfig, pageFiltersConfig, widgets]
  );

  useEffect(() => {
    if (!dataSources.length) return;
    const dsPayload: DataSourceWithSchema[] = dataSources.map((ds) => ({
      id: ds.id,
      schema: (ds as { schema?: { tables?: SchemaTable[] } }).schema,
    }));
    const enrichedGlobal = enrichFiltersWithTableNames(globalFiltersConfig, dsPayload);
    if (JSON.stringify(enrichedGlobal) !== JSON.stringify(globalFiltersConfig)) {
      setGlobalFiltersConfig(enrichedGlobal);
    }
    const enrichedPage = enrichFiltersWithTableNames(pageFiltersConfig, dsPayload);
    if (JSON.stringify(enrichedPage) !== JSON.stringify(pageFiltersConfig)) {
      setPageFiltersConfig(enrichedPage);
    }
  }, [dataSources, globalFiltersConfig, pageFiltersConfig, setGlobalFiltersConfig, setPageFiltersConfig]);

  const fetchFilterOptions = useCallback(
    (field: string, dataSourceId: string, ctx?: { tableName?: string; runtimeFilters?: typeof runtimeFilters; excludeField?: string }) => {
      const filterDef =
        combinedFiltersConfig.find(
          (f) => f.field === field && String(f.dataSourceId || '') === String(dataSourceId),
        ) || combinedFiltersConfig.find((f) => f.field === field);
      if (!activeDashboardId) return Promise.resolve([]);
      return chartService
        .getFilterOptions(activeDashboardId, field, dataSourceId, {
          tableName: ctx?.tableName || filterDef?.tableName,
          runtimeFilters: ctx?.runtimeFilters ?? runtimeFilters,
          excludeField: ctx?.excludeField || field,
        })
        .then((r) => (Array.isArray(r?.values) ? r.values : []));
    },
    [activeDashboardId, combinedFiltersConfig, runtimeFilters]
  );

  const fetchFilterFieldStats = useCallback(
    (field: string, dataSourceId: string, ctx?: { tableName?: string; runtimeFilters?: typeof runtimeFilters; excludeField?: string }) => {
      const filterDef =
        combinedFiltersConfig.find(
          (f) => f.field === field && String(f.dataSourceId || '') === String(dataSourceId),
        ) || combinedFiltersConfig.find((f) => f.field === field);
      if (!activeDashboardId) return Promise.resolve({ min: null, max: null });
      return chartService.getFilterFieldStats(activeDashboardId, field, dataSourceId, {
        tableName: ctx?.tableName || filterDef?.tableName,
        runtimeFilters: ctx?.runtimeFilters ?? runtimeFilters,
      });
    },
    [activeDashboardId, combinedFiltersConfig, runtimeFilters]
  );

  const handlePageLayoutChange = useCallback(
    (nextPageLayout: typeof layout) => {
      // Mirrors the guard in scheduleLayoutSync (page.tsx): widgets for the
      // active dashboard can render before pages/activePageId catch up, and
      // any layout react-grid-layout reports during that window is not
      // trustworthy (e.g. every widget collapsing to {x:0,y:index,w:1,h:1}).
      // scheduleLayoutSync only guards the backend *persist* -- without this
      // check here too, that same degenerate layout still overwrites the
      // real positions in the store (and gets cached per-dashboard on the
      // next switch), even though it never reaches the database.
      //
      // Collision policy lives in DashboardCanvas.commitLayout (swap / minimal
      // nudge on gesture end) — do not re-resolve here or mid-drag gets shoved.
      if (!initialLoadDoneRef.current) return;
      updatePageLayout(activePageId, nextPageLayout, defaultPageIdRef.current);
    },
    [activePageId, updatePageLayout]
  );

  const deletePage = useCallback(
    async (pageId: string, moveWidgetsToPageId?: string) => {
      if (!activeDashboardId) return;
      if (pages.length <= 1) {
        message.warning(t('cannot_delete_last_page'));
        return;
      }
      if (moveWidgetsToPageId) {
        const toMove = layout.filter(
          (l) => l.pageId === pageId || (!l.pageId && pageId === defaultPageIdRef.current)
        );
        for (const li of toMove) {
          await moveWidgetToPage(li.i, moveWidgetsToPageId);
        }
      }
      await chartService.deletePage(activeDashboardId, pageId);
      const remaining = pages.filter((p) => p.id !== pageId);
      setPages(remaining);
      if (activePageId === pageId) {
        setActivePageId(remaining[0]?.id || null);
      }
      if (defaultPageIdRef.current === pageId) {
        const next = remaining[0]?.id;
        if (next) {
          defaultPageIdRef.current = next;
          await chartService.setDefaultPage(activeDashboardId, next);
        }
      }
    },
    [activeDashboardId, pages, layout, activePageId, moveWidgetToPage, t]
  );

  return {
    filtersFailed,
    retryFilters,
    runtimeFilters,
    handleRuntimeFiltersChange,
    handleCrossFilter,
    handleDrillThrough,
    handleWidgetChartClick,
    globalFiltersConfig,
    pageFiltersConfig,
    combinedFiltersConfig,
    parametersConfig,
    parameterValues: shownParameterValues,
    currentViewState,
    applyViewState,
    handleViewApplied,
    initialViewId,
    openDefaultView,
    handleParameterChange,
    loadParameterOptions,
    saveParameters,
    filtersPanelOpen,
    setFiltersPanelOpen,
    filtersEditorOpen,
    setFiltersEditorOpen,
    pageFiltersEditorOpen,
    setPageFiltersEditorOpen,
    saveGlobalFilters,
    savePageFilters,
    dataSourceOptions,
    tableOptionsBySource,
    widgetScopeOptions,
    filterFieldConflicts,
    dataSourcesForFilters: dataSources,
    fetchFilterOptions,
    fetchFilterFieldStats,
    pages,
    setPages,
    activePageId,
    setActivePageId,
    defaultPageIdRef,
    initialLoadDone,
    pageWidgets,
    pageLayout,
    updatePageLayout,
    handlePageLayoutChange,
    updateChartLayout,
    moveWidgetToPage,
    deletePage,
    ...refreshControl,
  };
}
