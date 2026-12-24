import type { ChartData } from '../services/chartService';
import type { RuntimeFilter } from '../utils/filterOperators';
import { mergeFilterConfigs } from '../utils/filterConfigMerge';
import { resolveRuntimeFiltersForWidget } from '../utils/filterOperators';
import type { DashboardFilter } from '@/types/dashboard';

export type CoreWidgetType =
  | 'pie'
  | 'line'
  | 'area'
  | 'bar'
  | 'table'
  | 'scatter'
  | 'funnel'
  | 'heatmap'
  | 'stat'
  | 'text'
  | 'slicer'
  | 'filter'
  | 'donut'
  | 'gauge'
  | 'treemap'
  | 'waterfall'
  | 'bullet'
  | 'histogram'
  | 'divider'
  | 'image'
  | 'geo'
  | 'embed';

export type PluginWidgetType = string & { readonly __brand?: 'PluginWidgetType' };

export type WidgetType = CoreWidgetType | PluginWidgetType;

const NON_DATA_WIDGET_TYPES = new Set<string>(['text', 'slicer', 'filter', 'divider', 'image', 'embed']);

export function isNonDataWidget(chartType?: string): boolean {
  return NON_DATA_WIDGET_TYPES.has(chartType || '');
}

export type LayoutItem = {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  pageId?: string;
};

export type WidgetInstance = {
  id: string;
  dataSourceId?: string;
  title: string;
  chartType: WidgetType;
  chartQuery?: {
    x?: string;
    /** Date bucketing for X: year | quarter | month | week | day | hour */
    xGrain?: string;
    aggregate?: boolean;
    yMetric?: 'count' | 'sum' | 'none' | 'distinct_count' | 'avg' | 'min' | 'max' | 'mean';
    xMetrics?: { field: string; aggregation: string }[];
    yMetrics?: { field: string; aggregation: string }[];
    yMetricsSecondary?: { field: string; aggregation: string }[];
    y?: string;
    legend?: string;
    groupBy?: boolean;
    groupField?: string;
    groupSortBy?: 'field' | 'order';
    groupOrder?: 'asc' | 'desc';
    sortBy?: string;
    filters?: {
      field: string;
      operator: string;
      value: unknown;
      type: 'simple' | 'sql';
      sql?: string;
    }[];
    metricFilters?: {
      field: string;
      aggregation: string;
      operator: string;
      value: unknown;
    }[];
    tableName?: string;
    field?: string;
    mode?: 'single' | 'multi';
    dataSourceId?: string;
    /** Bound Query Editor saved SQL (integer id as string). */
    saved_query_id?: string | number;
    /** Frozen query-editor snapshot (integer id). */
    query_snapshot_id?: string | number;
    sortOrder?: 'asc' | 'desc';
    limit?: number;
    seriesLimit?: number;
    joins?: {
      table: string;
      alias?: string;
      on: { left: string; right: string } | string;
      type: string;
      relationshipId?: string;
      modelJoin?: boolean;
    }[];
    drillPath?: string[];
    interactionMode?: 'drill' | 'cross_filter';
    drillThrough?: {
      targetPageId: string;
      filterField?: string;
    };
  };
  chartOptions?: Record<string, unknown>;
  chartId?: string;
  chartData?: ChartData;
  isLoading?: boolean;
  error?: string | null;
  /** Non-fatal, e.g. "a dashboard filter replaced this widget's own saved
   * filter on the same field" — surfaced as a small indicator, not an error
   * state (chartData is still valid and rendered). */
  filterWarnings?: string[] | null;
  /** Dashboard filter fields this widget's own SQL couldn't apply. */
  unappliedFilters?: string[] | null;
  lastFetchedQueryHash?: string;
  isLocked?: boolean;
  /** Client-only LWW timestamp for collaborative edits */
  collabTs?: number;
  /** Visual filter values applied to this widget (field → selected values) */
  visualFilters?: Record<string, string[]>;
};

export interface Dashboard {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  config?: Record<string, unknown>;
  isFavorite?: boolean;
  collectionId?: string | null;
  chartCount?: number;
  widgets: WidgetInstance[];
  layout: LayoutItem[];
}

export type StudioMode = 'edit' | 'view';

export interface DashboardVersion {
  id: string;
  dashboardId: string;
  label: string;
  savedAt: number;
  /** Widget count for list display. Present on every version; kept separate from
   *  `widgets` below so the list endpoint doesn't have to ship the full snapshot. */
  widgetCount: number;
  /** Full snapshot payload — only populated after a dedicated single-version fetch
   *  (see restoreVersionSnapshot), not by the list endpoint. */
  widgets?: WidgetInstance[];
  layout?: LayoutItem[];
}

export function scopedFiltersForWidget(
  state: {
    runtimeFilters: RuntimeFilter[];
    globalFiltersConfig: DashboardFilter[];
    pageFiltersConfig: DashboardFilter[];
  },
  widget: WidgetInstance,
): RuntimeFilter[] {
  const configs = mergeFilterConfigs(state.globalFiltersConfig, state.pageFiltersConfig);
  return resolveRuntimeFiltersForWidget(state.runtimeFilters, configs, widget);
}

export type { RuntimeFilter };
