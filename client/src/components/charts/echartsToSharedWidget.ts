import type { ChartData } from '@/app/(dashboard)/dashboards/widgets/WidgetRendererConfig';
import { hydrateChartConfigFromQueryResult, rawChartConfig } from '@/components/charts/hydrateChartConfig';
import {
  categoriesFromEchartsConfig,
  extractBarOrientationOptions,
  horizontalCategoriesBottomUp,
  measureHintsFromEchartsConfig,
  promoteChartQueryToMultiMetrics,
} from '@/components/charts/normalizeMultiMetricChartQuery';
import { columnHeaderFromKey, resolveColumnHeader } from '@/utils/columnLabels';

import { DASHBOARD_SWITCHABLE_CHART_TYPES, isForecastEchartsConfig } from '@/components/charts/chartTypeCatalog';

export type SharedChartProps = {
  chartType: string;
  chartData: ChartData;
  chartOptions: Record<string, unknown>;
  chartQuery: Record<string, unknown>;
};

const SUPPORTED = new Set<string>([
  ...DASHBOARD_SWITCHABLE_CHART_TYPES,
  'bar_race',
  'line_race',
]);

const CHART_ANIMATION_DEFAULTS = {
  animation: true,
  animationDuration: 800,
  animationEasing: 'cubicOut',
} as const;

/** Presentation overrides stamped by the AI chart builder (aiserChartOptions). */
function extractAiserChartOptions(cfg: Record<string, unknown>): Record<string, unknown> {
  const stamped = cfg.aiserChartOptions;
  if (!stamped || typeof stamped !== 'object' || Array.isArray(stamped)) return {};
  const src = stamped as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ['barChartType', 'showDataLabel', 'showLegend', 'design', 'legendPosition'] as const) {
    if (src[key] !== undefined) out[key] = src[key];
  }
  return out;
}

function tagChatSource(props: SharedChartProps): SharedChartProps {
  return {
    ...props,
    chartOptions: { ...props.chartOptions, __source: 'ai_chat' },
  };
}

function rawConfig(config: unknown): Record<string, unknown> {
  return rawChartConfig(config);
}

function extractStatValue(cfg: Record<string, unknown>): number | null {
  const series = cfg.series as Array<Record<string, unknown>> | undefined;
  const first = series?.[0];
  if (!first) return null;
  const raw = first.data;
  if (Array.isArray(raw) && raw.length > 0) {
    const d0 = raw[0];
    if (d0 && typeof d0 === 'object' && 'value' in (d0 as object)) {
      const n = Number((d0 as { value: unknown }).value);
      return Number.isFinite(n) ? n : null;
    }
    const n = Number(d0);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof first.value === 'number') return first.value;
  return null;
}

function buildStatFromConfig(cfg: Record<string, unknown>): SharedChartProps | null {
  const value = extractStatValue(cfg);
  if (value == null) return null;
  const titleObj = cfg.title;
  const title =
    typeof titleObj === 'object' && titleObj !== null
      ? String((titleObj as { text?: string }).text || '')
      : String(titleObj || '');
  const meta = (cfg._chart_query as Record<string, unknown>) || {};
  return {
    chartType: 'stat',
    chartData: { x: [], y: [], value },
    chartOptions: {
      title: title || 'KPI',
      // The chat message wrapper (ChartMessage.tsx) always renders its own
      // chart-title header above this — StatWidget's 'tile' layout renders
      // title text unconditionally, so without this it showed twice.
      hideTitle: true,
      format: 'number',
      // 'tile' gives the card its own bordered, palette-tinted background — the
      // same layout StatWidget offers on a dashboard, but self-contained rather
      // than relying on outer grid-cell chrome the chat message bubble doesn't
      // provide (that's what made the plain 'default' layout read as bare text
      // floating in space instead of a KPI card).
      layout: 'tile',
      // No explicit showTrend here — StatWidget only renders a trend badge when
      // it can actually compute one (comparisonValue/sparklineValues), neither
      // of which chartData above provides, so this doesn't fabricate a trend;
      // it just stops pre-emptively hiding one if a future response adds them.
      ...CHART_ANIMATION_DEFAULTS,
    },
    chartQuery: meta,
  };
}

function toPlotNumber(d: unknown): number | null {
  if (d == null || d === '') return null;
  if (typeof d === 'object' && !Array.isArray(d) && d !== null && 'value' in d) {
    const v = (d as { value: unknown }).value;
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (Array.isArray(d)) {
    const n = Number(d[1] ?? d[0]);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(d);
  return Number.isFinite(n) ? n : null;
}

function isHelperForecastSeries(s: Record<string, unknown>): boolean {
  const n = String(s.name || '').toLowerCase();
  return (
    s._forecastCiHelper === true ||
    n === 'lower bound' ||
    n === '_ci_lower' ||
    n === '95% interval' ||
    n.includes('confidence') ||
    s.stack === 'confidence-band' ||
    s.stack === 'ci'
  );
}

function inferChartType(cfg: Record<string, unknown>): string | null {
  if (cfg.aiserWidgetType === 'stat') return 'stat';
  const stamped = cfg.aiserChartType;
  if (typeof stamped === 'string' && stamped.trim()) return stamped.trim().toLowerCase();
  const cq = cfg._chart_query as { chartType?: string } | undefined;
  if (typeof cq?.chartType === 'string' && cq.chartType.trim()) {
    return cq.chartType.trim().toLowerCase();
  }
  if (isForecastEchartsConfig(cfg)) return 'line';
  const series = cfg.series as Array<Record<string, unknown>> | undefined;
  const first = series?.[0];
  if (!first?.type) return null;
  let chartType = String(first.type);
  if (chartType === 'line' && series?.some((s) => {
    const area = s.areaStyle as { opacity?: number } | boolean | undefined;
    if (!area) return false;
    if (area === true) return true;
    const opacity = typeof area === 'object' && typeof area.opacity === 'number' ? area.opacity : 0.3;
    return opacity >= 0.2;
  })) chartType = 'area';
  if (chartType === 'pie') {
    const radius = first.radius;
    if (Array.isArray(radius) && parseFloat(String(radius[0])) > 0) chartType = 'donut';
  }
  if (chartType === 'heatmap') return 'heatmap';
  if (cfg.visualMap && chartType === 'scatter') return 'heatmap';
  // 'gauge' used to be folded into 'stat' here, so an AI-authored gauge chart always
  // rendered as a plain KPI tile with no indication anything different happened.
  // Gauge has a real, working renderer (ChartOptionsBuilder's `type === 'gauge'`
  // branch → an actual ECharts dial via EChartWidget) that only needs the same
  // single-scalar value stat needs — it reads chartData.value, then falls back to
  // chartData.y[0] / chartData.series[0].data[0], all of which the generic
  // buildFromEchartsConfig/buildFromQueryResult paths below already populate. So
  // letting 'gauge' fall through to `SUPPORTED.has(chartType)` (true — it's part of
  // DASHBOARD_SWITCHABLE_CHART_TYPES) now renders it as a real gauge instead of a
  // mislabeled stat card. This only affects charts the AI authored directly as
  // 'gauge' via resolveSharedChartProps — buildSharedChartPropsForType (the
  // in-place chart-type *switcher* path) never calls this function, and 'gauge'
  // is intentionally excluded from SAFE_CHART_TYPE_SWITCH_TARGETS, so switching an
  // arbitrary existing widget to Gauge is still not offered anywhere.
  if (chartType === 'stat') return 'stat';
  return SUPPORTED.has(chartType) ? chartType : null;
}

function isComplexEcharts(cfg: Record<string, unknown>): boolean {
  if (isForecastEchartsConfig(cfg)) return true;
  if (cfg.__animate) return true;
  const series = (cfg.series as Array<Record<string, unknown>> | undefined) || [];
  if (series.some((s) => s.markLine || s.stack === 'waterfall' || s.stack === 'confidence-band' || s.stack === 'ci')) {
    return true;
  }
  const graphic = cfg.graphic;
  if (!graphic) return false;
  // Only skip shared path for animation overlay graphics, not static heatmap labels.
  if (cfg.__animate || (cfg as { animation?: boolean }).animation === false) return true;
  return Array.isArray(graphic) && graphic.some((g) => {
    if (!g || typeof g !== 'object') return false;
    return (g as { type?: string }).type === 'group' && !!(g as { children?: unknown[] }).children?.length;
  });
}

function isNumericCellValue(val: unknown): boolean {
  if (typeof val === 'number' && Number.isFinite(val)) return true;
  if (typeof val === 'string' && val.trim() !== '' && !Number.isNaN(Number(val))) return true;
  return false;
}

function inferNumericColumns(rows: Record<string, unknown>[]): string[] {
  if (!rows?.length) return [];
  const sample = rows.find((row) => row && typeof row === 'object');
  if (!sample) return [];
  const keys = Object.keys(sample);
  return keys.filter((k) => rows.some((r) => r && isNumericCellValue(r[k])));
}

function inferLabelColumn(rows: Record<string, unknown>[], exclude: string[]): string | null {
  const sample = rows?.find((row) => row && typeof row === 'object');
  if (!sample) return null;
  const keys = Object.keys(sample);
  const dateKey = keys.find(
    (k) =>
      !exclude.includes(k) &&
      typeof sample[k] === 'string' &&
      /^\d{4}-\d{2}/.test(String(sample[k])),
  );
  if (dateKey) return dateKey;
  return keys.find((k) => !exclude.includes(k) && typeof sample[k] === 'string') || null;
}

function buildScatterFromQueryResult(
  rows: Record<string, unknown>[],
  message?: unknown,
): SharedChartProps | null {
  const numerics = inferNumericColumns(rows);
  if (!numerics.length) return null;

  const meta =
    (message as { executionMetadata?: { chart_query?: Record<string, unknown> } })?.executionMetadata
      ?.chart_query ||
    (message as { ai_metadata?: { chart_query?: Record<string, unknown> } })?.ai_metadata?.chart_query ||
    {};

  let xKey = String(meta.scatterX || meta.xMetric || meta.x || '');
  let yKey = String(meta.yMetric || meta.yField || meta.metric || '');

  if (!xKey || !numerics.includes(xKey)) xKey = numerics[0];
  if (!yKey || !numerics.includes(yKey) || yKey === xKey) {
    yKey = numerics.find((k) => k !== xKey) || numerics[0];
  }

  const labelKey = inferLabelColumn(rows, [xKey, yKey]);
  const labels = labelKey
    ? rows.map((r) => String(r[labelKey] ?? ''))
    : rows.map((_, i) => String(i + 1));

  const pointData = rows.map((r) => {
    const x = Number(r[xKey]);
    const y = Number(r[yKey]);
    return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0] as [number, number];
  });

  const formatLabel = (field: string) =>
    resolveColumnHeader(
      field,
      (message as { analyticsMetadata?: { column_display_names?: Record<string, string> } })?.analyticsMetadata
        ?.column_display_names,
    );

  return {
    chartType: 'scatter',
    chartData: {
      x: labels,
      y: pointData.map((p) => p[1]),
      series: [{ name: `${formatLabel(yKey)} vs ${formatLabel(xKey)}`, data: pointData }],
    },
    chartOptions: {
      xAxisLabel: formatLabel(xKey),
      yAxisLabel: formatLabel(yKey),
    },
    chartQuery: { x: xKey, yMetric: yKey, scatterX: xKey, aggregate: meta.aggregate || 'sum' },
  };
}

/** Chart types that can render one series per group value (vs. a single flat series). */
const GROUPABLE_CHART_TYPES = new Set(['bar', 'line', 'area']);

function buildFromQueryResult(
  rows: Record<string, unknown>[],
  chartType: string,
  message?: unknown
): SharedChartProps | null {
  if (!rows.length) return null;
  if (chartType === 'scatter') {
    return buildScatterFromQueryResult(rows, message);
  }
  const displayNames = (message as { analyticsMetadata?: { column_display_names?: Record<string, string> } })
    ?.analyticsMetadata?.column_display_names;
  const labelOf = (field: string) => resolveColumnHeader(field, displayNames);
  const keys = Object.keys(rows[0]);
  const meta =
    (message as { executionMetadata?: { chart_query?: Record<string, unknown> } })?.executionMetadata
      ?.chart_query ||
    (message as { ai_metadata?: { chart_query?: Record<string, unknown> } })?.ai_metadata?.chart_query ||
    {};

  const promoted = promoteChartQueryToMultiMetrics(meta as Record<string, unknown>, {
    queryResult: rows,
    measureHints: measureHintsFromEchartsConfig(
      (message as { echartsConfig?: Record<string, unknown> })?.echartsConfig,
    ),
  });

  let xKey = String(promoted.x || meta.x || meta.xField || meta.x_axis || '');
  const groupKeyRaw = String(promoted.groupField || meta.group || meta.groupField || meta.groupBy || '');
  const groupKey = groupKeyRaw && keys.includes(groupKeyRaw) && groupKeyRaw !== xKey ? groupKeyRaw : '';

  if (!xKey || !keys.includes(xKey)) {
    xKey =
      keys.find((k) => k !== groupKey && typeof rows[0][k] === 'string') ||
      keys.find((k) => k !== groupKey && !/^(id|_id)$/i.test(k)) ||
      keys[0];
  }

  const yMetrics =
    promoted.yMetrics?.filter((m) => m.field && keys.includes(m.field) && m.field !== xKey && m.field !== groupKey) ||
    [];
  let yKey = yMetrics[0]?.field || String(meta.yMetric || meta.yField || meta.metric || '');
  if (!yKey || !keys.includes(yKey) || isAggModeToken(yKey)) {
    yKey =
      keys.find((k) => k !== xKey && k !== groupKey && typeof rows[0][k] === 'number') ||
      keys.find((k) => k !== xKey && k !== groupKey && !Number.isNaN(Number(rows[0][k]))) ||
      keys[1];
  }
  if (!xKey || !yKey) return null;

  const chartQuery = promoteChartQueryToMultiMetrics(
    {
      ...meta,
      x: xKey,
      yMetrics: yMetrics.length
        ? yMetrics
        : [{ field: yKey, aggregation: 'none' }],
      groupField: groupKey || undefined,
      group: groupKey || undefined,
      yMetric: 'none',
      aggregate: meta.aggregate || 'none',
    },
    { queryResult: rows },
  );

  // The original chart may have been grouped (e.g. "revenue by month, split by region").
  // Re-derive from the raw rows using that same grouping rather than flattening to one
  // series per row — the previous version dropped the group entirely on every switch,
  // which is exactly what turned a grouped line chart into a garbled per-row pie.
  if (groupKey) {
    const xOrder: string[] = [];
    const groupOrder: string[] = [];
    const sums = new Map<string, Map<string, number>>();
    for (const row of rows) {
      const xVal = String(row[xKey] ?? '');
      const gVal = String(row[groupKey] ?? '');
      if (!xOrder.includes(xVal)) xOrder.push(xVal);
      if (!groupOrder.includes(gVal)) groupOrder.push(gVal);
      const yVal = Number(row[yKey]) || 0;
      const perX = sums.get(xVal) || new Map<string, number>();
      perX.set(gVal, (perX.get(gVal) || 0) + yVal);
      sums.set(xVal, perX);
    }

    if (GROUPABLE_CHART_TYPES.has(chartType)) {
      const series = groupOrder.map((g) => ({
        name: g,
        data: xOrder.map((x) => sums.get(x)?.get(g) ?? 0),
      }));
      return {
        chartType,
        chartData: { x: xOrder, y: series[0]?.data ?? [], series },
        chartOptions: { yAxisLabel: labelOf(yKey) },
        chartQuery: { ...chartQuery, yMetrics: [{ field: yKey, aggregation: 'none' }], groupField: groupKey },
      };
    }

    // Chart type doesn't support multiple series (pie/donut/table/…) — collapse the
    // group dimension by summing across groups per x, giving correct per-category
    // totals instead of one slice per raw (x, group) row.
    const collapsed = xOrder.map((x) => {
      const perX = sums.get(x);
      let total = 0;
      perX?.forEach((v) => {
        total += v;
      });
      return total;
    });
    return {
      chartType,
      chartData: { x: xOrder, y: collapsed, series: [{ name: labelOf(yKey), data: collapsed }] },
      chartOptions: { yAxisLabel: labelOf(yKey) },
      chartQuery: { ...chartQuery, yMetrics: [{ field: yKey, aggregation: 'none' }], groupField: undefined },
    };
  }

  const measureFields =
    (chartQuery.yMetrics || [])
      .map((m) => m.field)
      .filter((f) => f && keys.includes(f) && f !== xKey) || [yKey];

  // Single-series chart types keep the first measure only
  const fieldsForType =
    chartType === 'pie' || chartType === 'donut' || chartType === 'funnel' || chartType === 'stat'
      ? measureFields.slice(0, 1)
      : measureFields;

  const x = rows.map((r) => String(r[xKey] ?? ''));
  const all = fieldsForType.map((field) => ({
    name: labelOf(field),
    data: rows.map((r) => Number(r[field]) || 0),
  }));
  // Measures of very different size (a count beside an average amount): the small one gets its own axis on the
  // right, or its bars are too short to see.
  const { primary: series, secondary } = GROUPABLE_CHART_TYPES.has(chartType) && chartType !== 'pie' && chartType !== 'donut'
    ? splitByScale(all)
    : { primary: all, secondary: [] as typeof all };

  return {
    chartType,
    chartData: {
      x,
      y: series[0]?.data || [],
      series,
      ...(secondary.length ? { secondarySeries: secondary } : {}),
    },
    chartOptions: {
      yAxisLabel: series.length === 1 ? series[0].name : labelOf(yKey),
      ...(secondary.length ? { yAxisSecondaryLabel: secondary.map((s) => s.name).join(', ') } : {}),
    },
    chartQuery: {
      ...chartQuery,
      yMetrics: fieldsForType.map((field) => ({ field, aggregation: 'none' })),
    },
  };
}

/** At this ratio between the largest values of two measures, the smaller one can't be read on the same axis. */
export const SCALE_RATIO = 10;

/** Two or three measures whose sizes differ by SCALE_RATIO or more: the small ones go to a second (right) axis.
 * Anything else stays on one axis. */
export function splitByScale<T extends { name: string; data: number[] }>(all: T[]): { primary: T[]; secondary: T[] } {
  if (all.length < 2 || all.length > 3) return { primary: all, secondary: [] };
  const peak = (s: T) => Math.max(0, ...s.data.map((v) => Math.abs(Number(v) || 0)));
  const peaks = all.map(peak);
  const top = Math.max(...peaks);
  if (!top) return { primary: all, secondary: [] };
  const small = all.filter((_, i) => peaks[i] > 0 && top / peaks[i] >= SCALE_RATIO);
  if (!small.length || small.length === all.length) return { primary: all, secondary: [] };
  return { primary: all.filter((s) => !small.includes(s)), secondary: small };
}

function isAggModeToken(value: string): boolean {
  return ['count', 'sum', 'none', 'distinct_count', 'avg', 'min', 'max', 'mean'].includes(
    value.trim().toLowerCase(),
  );
}

function buildScatterFromEchartsConfig(cfg: Record<string, unknown>): SharedChartProps | null {
  const series = (cfg.series as Array<Record<string, unknown>>) || [];
  const scatterSeries = series.filter((s) => String(s.type || '') === 'scatter');
  if (!scatterSeries.length) return null;

  const xAxis = Array.isArray(cfg.xAxis) ? (cfg.xAxis[0] as Record<string, unknown>) : (cfg.xAxis as Record<string, unknown>);
  const xLabels = ((xAxis?.data as unknown[]) || []).map((v) => String(v ?? ''));

  const mappedSeries = scatterSeries.map((s, i) => {
    const raw = (s.data as unknown[]) || [];
    const data = raw.map((d, idx) => {
      if (Array.isArray(d) && d.length >= 2) {
        const x = Number(d[0]);
        const y = Number(d[1]);
        return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0] as [number, number];
      }
      const y = typeof d === 'number' ? d : Number(d) || 0;
      const xVal = xLabels[idx];
      const x = typeof xVal === 'number' ? xVal : parseFloat(String(xVal));
      return [Number.isFinite(x) ? x : idx, y] as [number, number];
    });
    return { name: String(s.name || `Series ${i + 1}`), data };
  });

  if (!mappedSeries.length || !mappedSeries[0]?.data?.length) return null;

  return {
    chartType: 'scatter',
    chartData: {
      x: xLabels.length ? xLabels : mappedSeries[0].data.map((_, idx) => String(idx + 1)),
      y: mappedSeries[0].data.map((p) => (Array.isArray(p) ? p[1] : 0)),
      series: mappedSeries,
    },
    chartOptions: { ...CHART_ANIMATION_DEFAULTS, animation: cfg.animation ?? true, ...extractAiserChartOptions(cfg) },
    chartQuery: {},
  };
}

function buildHeatmapFromEcharts(cfg: Record<string, unknown>): SharedChartProps | null {
  const series = (cfg.series as Array<Record<string, unknown>>) || [];
  const hm = series.find((s) => s.type === 'heatmap') || series[0];
  if (!hm) return null;
  const raw = (hm.data as unknown[]) || [];
  const xAxis = Array.isArray(cfg.xAxis) ? (cfg.xAxis[0] as Record<string, unknown>) : (cfg.xAxis as Record<string, unknown>);
  const yAxis = Array.isArray(cfg.yAxis) ? (cfg.yAxis[0] as Record<string, unknown>) : (cfg.yAxis as Record<string, unknown>);
  const xLabels = ((xAxis?.data as unknown[]) || []).map(String);
  const yLabels = ((yAxis?.data as unknown[]) || []).map(String);
  const matrix: number[][] = [];
  for (const cell of raw) {
    if (Array.isArray(cell) && cell.length >= 3) {
      const xi = Number(cell[0]);
      const yi = Number(cell[1]);
      const val = Number(cell[2]) || 0;
      if (!matrix[yi]) matrix[yi] = [];
      matrix[yi][xi] = val;
    }
  }
  const flat = matrix.flatMap((row, yi) =>
    row.map((val, xi) => [xLabels[xi] || String(xi), yLabels[yi] || String(yi), val] as [string, string, number])
  );
  return {
    chartType: 'heatmap',
    chartData: {
      x: xLabels,
      y: yLabels,
      series: [{ name: 'Heatmap', data: flat.map(([, , v]) => v) }],
      heatmap: flat,
    },
    chartOptions: { visualMap: cfg.visualMap, ...CHART_ANIMATION_DEFAULTS, animation: cfg.animation ?? true },
    chartQuery: {},
  };
}

function encodeDimensionName(encode: Record<string, unknown> | undefined, key: 'x' | 'y'): string | null {
  if (!encode) return null;
  const raw = encode[key];
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (Array.isArray(raw) && raw.length > 0) {
    const first = raw[0];
    if (typeof first === 'string' && first.trim()) return first;
    if (typeof first === 'number' && Number.isFinite(first)) return String(first);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return null;
}

function buildFromDatasetEncode(cfg: Record<string, unknown>, chartType: string): SharedChartProps | null {
  const ds = cfg.dataset as Record<string, unknown> | undefined;
  const rows = ds?.source as Record<string, unknown>[] | undefined;
  if (!rows?.length) return null;

  if (chartType === 'scatter') {
    return buildScatterFromQueryResult(rows);
  }

  const series = (cfg.series as Array<Record<string, unknown>>) || [];
  const first = series.find((s) => SUPPORTED.has(String(s.type || chartType))) || series[0];
  if (!first) return null;

  const encode = first.encode as Record<string, unknown> | undefined;
  const dimensions = (ds?.dimensions as string[] | undefined) || Object.keys(rows[0] || {});
  let xKey = encodeDimensionName(encode, 'x');
  let yKey = encodeDimensionName(encode, 'y');

  if (xKey && !Number.isNaN(Number(xKey))) {
    xKey = dimensions[Number(xKey)] || xKey;
  }
  if (yKey && !Number.isNaN(Number(yKey))) {
    yKey = dimensions[Number(yKey)] || yKey;
  }

  const keys = Object.keys(rows[0] || {});
  if (!xKey || !keys.includes(xKey)) {
    xKey =
      keys.find((k) => typeof rows[0][k] === 'string') ||
      keys.find((k) => !/^(id|_id)$/i.test(k)) ||
      keys[0];
  }
  if (!yKey || !keys.includes(yKey)) {
    yKey =
      keys.find((k) => k !== xKey && typeof rows[0][k] === 'number') ||
      keys.find((k) => k !== xKey && !Number.isNaN(Number(rows[0][k]))) ||
      keys.find((k) => k !== xKey) ||
      keys[1];
  }
  if (!xKey || !yKey) return null;

  const x = rows.map((r) => String(r[xKey] ?? ''));
  const mappedSeries = series
    .filter((s) => SUPPORTED.has(String(s.type || chartType)))
    .map((s, i) => {
      const enc = s.encode as Record<string, unknown> | undefined;
      let metricKey = encodeDimensionName(enc, 'y') || yKey;
      if (metricKey && !Number.isNaN(Number(metricKey))) {
        metricKey = dimensions[Number(metricKey)] || metricKey;
      }
      const data = rows.map((r) => Number(r[metricKey]) || 0);
      return { name: String(s.name || metricKey || `Series ${i + 1}`), data };
    });

  if (!mappedSeries.length || !x.length) return null;

  const measureFields = mappedSeries
    .map((s, i) => {
      const enc = series[i]?.encode as Record<string, unknown> | undefined;
      let metricKey = encodeDimensionName(enc, 'y') || yKey;
      if (metricKey && !Number.isNaN(Number(metricKey))) {
        metricKey = dimensions[Number(metricKey)] || metricKey;
      }
      return metricKey;
    })
    .filter(Boolean) as string[];

  const chartQuery = promoteChartQueryToMultiMetrics(
    {
      x: xKey,
      yMetrics: uniqueMeasureFields(measureFields).map((field) => ({
        field,
        aggregation: 'none',
      })),
      yMetric: 'none',
    },
    { queryResult: rows, measureHints: measureHintsFromEchartsConfig(cfg) },
  );

  return {
    chartType,
    chartData: {
      x,
      y: mappedSeries[0]?.data || [],
      series: mappedSeries,
    },
    chartOptions: {
      ...CHART_ANIMATION_DEFAULTS,
      animation: cfg.animation ?? true,
      ...extractBarOrientationOptions(cfg),
      ...extractAiserChartOptions(cfg),
    },
    chartQuery: chartQuery as Record<string, unknown>,
  };
}

function uniqueMeasureFields(fields: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of fields) {
    const key = String(f || '').trim();
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    out.push(key);
  }
  return out;
}

function buildFromEchartsConfig(cfg: Record<string, unknown>, chartType: string): SharedChartProps | null {
  if (chartType === 'heatmap') {
    return buildHeatmapFromEcharts(cfg);
  }
  if (chartType === 'scatter') {
    const scatter = buildScatterFromEchartsConfig(cfg);
    if (scatter) return scatter;
  }

  const ds = cfg.dataset as Record<string, unknown> | undefined;
  const dsSource = ds?.source as unknown[] | undefined;
  const series = (cfg.series as Array<Record<string, unknown>>) || [];
  const usesDatasetEncode =
    Array.isArray(dsSource) &&
    dsSource.length > 0 &&
    series.some((s) => s.encode && typeof s.encode === 'object');

  if (usesDatasetEncode) {
    const fromDataset = buildFromDatasetEncode(cfg, chartType);
    if (fromDataset) return fromDataset;
  }

  const xAxis = Array.isArray(cfg.xAxis) ? (cfg.xAxis[0] as Record<string, unknown>) : (cfg.xAxis as Record<string, unknown>);
  const categories = categoriesFromEchartsConfig(cfg);
  const xRaw = categories.length ? categories : ((xAxis?.data as unknown[]) || []);
  const x = xRaw.map((v) => String(v ?? ''));

  const mappedSeries = series
    .filter((s) => !isHelperForecastSeries(s) && SUPPORTED.has(String(s.type || chartType)))
    .map((s, i) => {
      const raw = (s.data as unknown[]) || [];
      const data = raw.map((d) => toPlotNumber(d));
      return { name: String(s.name || `Series ${i + 1}`), data };
    });

  if (!mappedSeries.length || (!x.length && !mappedSeries[0]?.data?.length)) return null;

  // A horizontal bar option lists categories bottom-to-top; chart data is in row order (first
  // row on top), the same as a dashboard's SQL rows, so the shared renderer orients both alike.
  if (horizontalCategoriesBottomUp(cfg)) {
    x.reverse();
    for (const s of mappedSeries) s.data.reverse();
  }

  const chartData: ChartData = {
    x: x.length ? x : mappedSeries[0].data.map((_, i) => String(i + 1)),
    y: mappedSeries[0]?.data || [],
    series: mappedSeries,
  };

  const meta = (cfg._chart_query as Record<string, unknown>) || {};
  const chartQuery = promoteChartQueryToMultiMetrics(meta, {
    measureHints: [
      ...measureHintsFromEchartsConfig(cfg),
      ...mappedSeries.map((s) => s.name),
    ],
  });

  return {
    chartType,
    chartData,
    chartOptions: {
      ...CHART_ANIMATION_DEFAULTS,
      animation: cfg.animation ?? true,
      ...extractBarOrientationOptions(cfg),
      ...extractAiserChartOptions(cfg),
    },
    chartQuery: chartQuery as Record<string, unknown>,
  };
}

/** Map chat echarts payload + query rows to dashboard WidgetRenderer props when safe. */
export function resolveSharedChartProps(
  config: unknown,
  queryResult: Record<string, unknown>[] | null | undefined,
  message?: unknown
): SharedChartProps | null {
  const hydrated = hydrateChartConfigFromQueryResult(config, queryResult);
  const cfg = rawConfig(hydrated);
  if (!cfg.series) return null;
  if (isComplexEcharts(cfg)) return null;

  const chartType = inferChartType(cfg);
  if (!chartType) return null;

  if (chartType === 'stat') {
    const fromStat = buildStatFromConfig(cfg);
    if (fromStat) return tagChatSource(fromStat);
    // Fall through to query rows if the stat series is empty. ('gauge' no longer
    // reaches this branch — inferChartType above stopped coercing it to 'stat'.)
  }

  // Prefer populated ECharts option over re-inferring columns from query rows
  const series = (cfg.series as Array<Record<string, unknown>>) || [];
  const hasPopulatedSeries = series.some((s) => {
    const raw = (s.data as unknown[]) || [];
    return raw.length > 0;
  });
  const hasDatasetSource =
    cfg.dataset &&
    typeof cfg.dataset === 'object' &&
    Array.isArray((cfg.dataset as Record<string, unknown>).source) &&
    ((cfg.dataset as Record<string, unknown>).source as unknown[]).length > 0;

  if (chartType !== 'stat' && (hasPopulatedSeries || hasDatasetSource)) {
    const fromCfg = buildFromEchartsConfig(cfg, chartType);
    if (fromCfg) return tagChatSource(fromCfg);
  }

  if (queryResult && queryResult.length > 0) {
    if (chartType === 'stat' && queryResult.length === 1) {
      const row = queryResult[0];
      const numerics = Object.keys(row).filter((k) => isNumericCellValue(row[k]));
      const yKey =
        String(
          ((message as { executionMetadata?: { chart_query?: { yMetric?: string } } })?.executionMetadata
            ?.chart_query?.yMetric ||
            '') as string,
        ) || numerics[0];
      if (yKey && row[yKey] != null) {
        return tagChatSource({
          chartType: 'stat',
          chartData: { x: [], y: [], value: Number(row[yKey]) },
          // Same layout choice as buildStatFromConfig above — keep both stat-building
          // paths in this file rendering identically rather than drifting apart.
          // title: switching chart type to KPI used to show the raw column key
          // (e.g. "avg_order_value") instead of a formatted label — the same
          // columnHeaderFromKey helper already used for table column headers
          // below fixes that. hideTitle: true for the same reason as
          // buildStatFromConfig above — ChartMessage.tsx's own header already
          // shows this title.
          chartOptions: { title: columnHeaderFromKey(yKey), hideTitle: true, format: 'number', layout: 'tile' },
          chartQuery: { yMetric: yKey },
        });
      }
    }
    const fromRows = buildFromQueryResult(queryResult, chartType, message);
    if (fromRows) {
      fromRows.chartOptions = {
        ...fromRows.chartOptions,
        ...CHART_ANIMATION_DEFAULTS,
        animation: cfg.animation ?? (config as Record<string, unknown>)?.__animate ?? true,
      };
      return tagChatSource(fromRows);
    }
  }

  const fallback = buildFromEchartsConfig(cfg, chartType);
  return fallback ? tagChatSource(fallback) : null;
}

/** Build dashboard WidgetRenderer props from query rows (used for chat chart-type switching). */
export function buildSharedChartPropsForType(
  rows: Record<string, unknown>[],
  chartType: string,
  message?: unknown,
): SharedChartProps | null {
  if (!rows.length || chartType === 'table') return null;

  const props = buildFromQueryResult(rows, chartType, message);
  if (!props) return null;

  const chartOptions: Record<string, unknown> = {
    ...props.chartOptions,
    ...CHART_ANIMATION_DEFAULTS,
    showLegend: chartType === 'pie' || chartType === 'donut' ? true : props.chartOptions?.showLegend,
    // Same tile treatment as the AI's own stat responses — manually switching an
    // existing chart to "Stat" via the chart-type menu shouldn't look different.
    // buildFromQueryResult above never sets a title (chartOptions: {} for every
    // chart type — the outer ChartMessage.tsx header owns the title and stays
    // stable across type switches), so without hideTitle here StatWidget fell
    // back to its generic "Key Metric" placeholder every time a chart was
    // switched to Stat — read as "the title changed" even though the real
    // title (in the header) never moved.
    ...(chartType === 'stat' ? { layout: props.chartOptions?.layout || 'tile', hideTitle: true } : {}),
  };
  if (chartType === 'donut') {
    chartOptions.innerRadius = 40;
  } else if (chartType === 'pie') {
    chartOptions.innerRadius = 0;
  }

  return tagChatSource({
    ...props,
    chartType,
    chartOptions,
  });
}
