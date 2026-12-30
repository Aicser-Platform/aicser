import type { StateCreator } from 'zustand';
import type { ChartData } from '../../services/chartService';
import {
  refreshWidgetsBatchData,
  studioFilterConfigs,
} from '../../services/dashboardDataService';
import { runWithConcurrency, type RefreshResult } from '../../utils/dashboardRefresh';
import {
  createNextDrillState,
  drillStateAtLevel,
  type WidgetDrillState,
} from '../../utils/drillDownHelpers';
import type { RuntimeFilter } from '../../utils/filterOperators';
import type { DashboardFilter, ParameterValues } from '@/types/dashboard';
import { isNonDataWidget, type LayoutItem, type WidgetInstance } from '../dashboardStoreTypes';
import { isRemixSnapshotWidget } from '../../utils/remixSnapshotHydration';

export type DashboardRuntimeSlice = {
  runtimeFilters: RuntimeFilter[];
  setRuntimeFilters: (filters: RuntimeFilter[]) => void;
  /** Picked parameter values (only those changed from the defaults are sent). */
  parameterValues: ParameterValues;
  setParameterValues: (values: ParameterValues) => void;
  globalFiltersConfig: DashboardFilter[];
  setGlobalFiltersConfig: (filters: DashboardFilter[]) => void;
  pageFiltersConfig: DashboardFilter[];
  setPageFiltersConfig: (filters: DashboardFilter[]) => void;
  widgetDrillState: Record<string, WidgetDrillState>;
  setWidgetDrillState: (widgetId: string, state: WidgetDrillState | null) => void;
  drillInto: (widgetId: string, field: string, value: unknown) => Promise<void>;
  drillUp: (widgetId: string, toLevel: number) => Promise<void>;
  clearDrill: (widgetId: string) => Promise<void>;
  refreshAllChartData: (widgetIds?: string[]) => Promise<RefreshResult>;
};

type StoreWithRuntime = DashboardRuntimeSlice & {
  activeDashboardId: string | null;
  widgets: WidgetInstance[];
  layout: LayoutItem[];
  dashboards: { id: string; widgets: WidgetInstance[]; config?: Record<string, unknown> }[];
  partitionSeriesData: (data: ChartData, widget: WidgetInstance) => ChartData;
  fetchChartData: (widgetId: string) => Promise<void>;
};

type BatchResponse = Awaited<ReturnType<typeof refreshWidgetsBatchData>>;

/** Batch requests of the refreshes now running. Opening a dashboard can start the same refresh twice, the second
 * after its widgets were reloaded: it reuses these answers (also those already in) and puts them on the new widgets. */
const _batchRequests = new Map<string, Promise<BatchResponse>>();

/** How long one batch of widget data may take before each widget offers Try again. */
const WIDGET_BATCH_LIMIT_MS = 120_000;
class WidgetBatchTimeout extends Error {}

/** Widgets per data request, and requests at a time: a large dashboard fills in from the top instead of
 * waiting for its slowest query before showing anything. */
const WIDGET_BATCH_SIZE = 12;
const WIDGET_BATCH_CONCURRENCY = 2;

/** Widgets in reading order (top to bottom, left to right), split into requests. */
export function widgetBatches(widgets: WidgetInstance[], layout: LayoutItem[]): WidgetInstance[][] {
  const place = new Map(layout.map((l) => [l.i, l]));
  const ordered = [...widgets].sort((a, b) => {
    const pa = place.get(a.id);
    const pb = place.get(b.id);
    return (pa?.y ?? 0) - (pb?.y ?? 0) || (pa?.x ?? 0) - (pb?.x ?? 0);
  });
  const batches: WidgetInstance[][] = [];
  for (let i = 0; i < ordered.length; i += WIDGET_BATCH_SIZE) batches.push(ordered.slice(i, i + WIDGET_BATCH_SIZE));
  return batches;
}

export const createDashboardRuntimeSlice: StateCreator<
  StoreWithRuntime,
  [],
  [],
  DashboardRuntimeSlice
> = (set, get) => ({
  runtimeFilters: [],
  parameterValues: {},
  globalFiltersConfig: [],
  pageFiltersConfig: [],
  widgetDrillState: {},

  setRuntimeFilters: (filters) => set({ runtimeFilters: filters }),
  setParameterValues: (values) => set({ parameterValues: values }),

  setWidgetDrillState: (widgetId, state) =>
    set((s) => {
      const next = { ...s.widgetDrillState };
      if (state) next[widgetId] = state;
      else delete next[widgetId];
      return { widgetDrillState: next };
    }),

  drillInto: async (widgetId, field, value) => {
    const widget = get().widgets.find((w) => w.id === widgetId);
    if (!widget) return;
    const current = get().widgetDrillState[widgetId];
    const next = createNextDrillState(widget, current, field, value);
    if (!next) return;
    get().setWidgetDrillState(widgetId, next);
    await get().fetchChartData(widgetId);
  },

  drillUp: async (widgetId, toLevel) => {
    const current = get().widgetDrillState[widgetId];
    if (!current) return;
    const next = drillStateAtLevel(current, toLevel);
    if (next.filters.length === 0) {
      get().setWidgetDrillState(widgetId, null);
    } else {
      get().setWidgetDrillState(widgetId, next);
    }
    await get().fetchChartData(widgetId);
  },

  clearDrill: async (widgetId) => {
    get().setWidgetDrillState(widgetId, null);
    await get().fetchChartData(widgetId);
  },

  setGlobalFiltersConfig: (filters) =>
    set((s) => {
      const activeId = s.activeDashboardId;
      // Keep dashboards[].config.global_filters in sync so later writers
      // (tags/publish/feed snapshot) do not overwrite newer filter saves
      // with a stale in-memory config.
      const dashboards = activeId
        ? s.dashboards.map((d) =>
            String(d.id) === String(activeId)
              ? { ...d, config: { ...(d.config || {}), global_filters: filters } }
              : d,
          )
        : s.dashboards;
      return { globalFiltersConfig: filters, dashboards };
    }),

  setPageFiltersConfig: (filters) => set({ pageFiltersConfig: filters }),

  refreshAllChartData: async (widgetIds?: string[]) => {
    const state = get();
    const activeDashboardId = state.activeDashboardId;
    const { widgets } = state;
    const targets = widgetIds?.length
      ? widgets.filter((w) => widgetIds.includes(w.id))
      : widgets;
    const toRefresh = targets.filter(
      (w) => w.chartId && !isNonDataWidget(w.chartType) && !isRemixSnapshotWidget(w),
    );

    if (!toRefresh.length) {
      return { ok: 0, failed: 0, total: 0 };
    }

    if (!activeDashboardId) {
      return { ok: 0, failed: toRefresh.length, total: toRefresh.length };
    }

    const requestState = JSON.stringify([state.runtimeFilters, state.parameterValues, state.widgetDrillState]);
    const startedKeys: string[] = [];

    const run = (async () => {
      set((s) => {
        const loadingIds = new Set(toRefresh.map((w) => w.id));
        const nextWidgets = s.widgets.map((w) =>
          loadingIds.has(w.id) ? { ...w, isLoading: true, error: null } : w,
        );
        const dashboards = s.dashboards.map((d) =>
          d.id === activeDashboardId ? { ...d, widgets: nextWidgets } : d,
        );
        return { widgets: nextWidgets, dashboards };
      });

      const runBatch = async (batchWidgets: WidgetInstance[]): Promise<RefreshResult> => {
        const applyBatchResults = (
          results: Array<{
            widget_id?: string;
            chart_id: string;
            success: boolean;
            data?: ChartData;
            error?: string;
            unapplied_filters?: string[];
          }>,
        ) => {
          const byWidget = new Map<string, (typeof results)[number]>();
          results.forEach((r) => {
            if (r.widget_id) byWidget.set(r.widget_id, r);
          });
          set((s) => {
            // Another dashboard was opened meanwhile: these results aren't for what is on screen.
            if (s.activeDashboardId !== activeDashboardId) return s;
            const refreshIds = new Set(batchWidgets.map((w) => w.id));
            const nextWidgets = s.widgets.map((w) => {
              if (!refreshIds.has(w.id)) return w;
              const result = byWidget.get(w.id) ?? results.find((r) => r.chart_id === w.chartId);
              if (!result) return { ...w, isLoading: false, error: 'No result' };
              if (!result.success) {
                return { ...w, isLoading: false, error: result.error || 'Failed to fetch chart data' };
              }
              const processedData = get().partitionSeriesData(result.data!, w);
              return {
                ...w,
                chartData: processedData,
                unappliedFilters: result.unapplied_filters,
                isLoading: false,
                error: null,
              };
            });
            const dashboards = s.dashboards.map((d) =>
              d.id === activeDashboardId ? { ...d, widgets: nextWidgets } : d,
            );
            return { widgets: nextWidgets, dashboards };
          });
        };

        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const filterConfigs = studioFilterConfigs(state.globalFiltersConfig, state.pageFiltersConfig);
          const key = `${activeDashboardId}:${batchWidgets.map((w) => w.id).join(',')}:${requestState}`;
          let request = _batchRequests.get(key);
          if (!request) {
            request = refreshWidgetsBatchData({
              dashboardId: activeDashboardId,
              widgets: batchWidgets,
              runtimeFilters: state.runtimeFilters,
              filterConfigs,
              drillStateByWidget: state.widgetDrillState,
              parameters: state.parameterValues,
            });
            _batchRequests.set(key, request);
            startedKeys.push(key);
          }
          // A batch that never answers must not leave every widget on its skeleton.
          const batch = await Promise.race([
            request,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new WidgetBatchTimeout()), WIDGET_BATCH_LIMIT_MS);
            }),
          ]);
          clearTimeout(timer);
          applyBatchResults(batch.results);
          return { ok: batch.ok, failed: batch.failed, total: batch.total };
        } catch (error) {
          clearTimeout(timer);
          if (error instanceof WidgetBatchTimeout) {
            console.warn('Widget data still pending', {
              request: 'dashboards/widgets/batch',
              dashboardId: activeDashboardId,
              widgets: batchWidgets.length,
              ms: WIDGET_BATCH_LIMIT_MS,
            });
            // Each widget offers its own Try again; asking every widget again one by one would only pile on.
            applyBatchResults(
              batchWidgets.map((w) => ({ widget_id: w.id, chart_id: String(w.chartId), success: false, error: 'Query timed out' })),
            );
            return { ok: 0, failed: batchWidgets.length, total: batchWidgets.length };
          }
          await runWithConcurrency(batchWidgets, (w) => get().fetchChartData(w.id));
          const after = get().widgets;
          let ok = 0;
          let failed = 0;
          batchWidgets.forEach((w) => {
            const current = after.find((x) => x.id === w.id);
            if (current?.error) failed += 1;
            else ok += 1;
          });
          return { ok, failed, total: batchWidgets.length };
        }
      };

      const total: RefreshResult = { ok: 0, failed: 0, total: 0 };
      await runWithConcurrency(
        widgetBatches(toRefresh, state.layout),
        async (batchWidgets) => {
          if (get().activeDashboardId !== activeDashboardId) return;
          const result = await runBatch(batchWidgets);
          total.ok += result.ok;
          total.failed += result.failed;
          total.total += result.total;
        },
        WIDGET_BATCH_CONCURRENCY,
      );
      return total;
    })();

    try {
      return await run;
    } finally {
      startedKeys.forEach((key) => _batchRequests.delete(key));
    }
  },
});

export type { WidgetDrillState };
