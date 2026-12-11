/**
 * Builds complete ECharts options configuration
 * Combines all configuration pieces into a complete chart option
 */
import {
  ChartConfig,
  ChartData,
  type ChartValueFormat,
  formatByValueFormat,
  legendSide,
  type NumberStyle,
  CHART_COLORS,
  DEFAULT_CHART_CONFIG,
  getBaseTooltipConfig,
  getBaseLegendConfig,
  getBaseGridConfig,
  getXAxisConfig,
  getYAxisConfig,
  getColorsFromPalette,
} from './WidgetRendererConfig';
import { buildSeriesForType } from './ChartSeriesBuilder';
import { getPieLayout } from './chartLayoutUtils';
import { resolveChartPaletteId } from '../utils/chartPaletteCatalog';
import { orientDataForHorizontalBar } from '@/components/charts/normalizeMultiMetricChartQuery';
import { compileDesignToEcharts, normalizeChartDesign } from './chartDesign';
import { DEFAULT_PIE_MAX_SLICES, groupSmallSlices } from '../utils/pieSlices';
import { columnHeaderFromKey } from '@/utils/columnLabels';
import { applyColorOverrides, type ColorOverrides } from './colorOverrides';
import { makeCategoryLabelFormatter } from '../utils/numberFormatter';
import { applyDataLabelPosition, applyValueAxisRange } from './dataLabelPosition';
import { applyAnalyticsOverlays } from './chartAnalyticsOverlays';
import { applyTextStyles, type TextStyleConfig } from './textStyles';
import { applyAnnotations, makeAxisTitlesClickable, type ChartAnnotation } from './chartNotes';
import {
  DEFAULT_CHART_TEXT,
  type ChartText,
  bulletParts,
  funnelLabels,
  heatmapScale,
  histogramParts,
  primaryValues,
  sankeyParts,
  treemapLabels,
  waterfallParts,
} from './extendedCharts';

/** Reference / average line labels: plain muted text, never the bars' white-on-color outline. */
const MARK_LABEL = { color: CHART_COLORS.text.secondary, textBorderWidth: 0, fontWeight: 'normal' as const };

/** Format a numeric value according to the widget's configured valueFormat. */
function fmtVal(v: unknown, valueFormat?: string, style?: NumberStyle): string {
  const num = Number(v);
  if (isNaN(num)) return String(v ?? '');
  switch (valueFormat) {
    case 'compact': {
      const abs = Math.abs(num);
      if (abs >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(1)}B`;
      if (abs >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
      if (abs >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
      return num.toLocaleString();
    }
    case 'currency': {
      // Tooltips show the full amount in the chart's own currency symbol.
      const d = style?.valueDecimals;
      const amount = Math.abs(num).toLocaleString(
        undefined,
        d === undefined ? { maximumFractionDigits: 2 } : { minimumFractionDigits: d, maximumFractionDigits: d },
      );
      return `${num < 0 ? '-' : ''}${style?.currencySymbol || '$'}${amount}`;
    }
    case 'percent':
      // Same scaling as axes and labels: a 0.15 ratio reads 15%.
      return formatByValueFormat(num, 'percent', style);
    default: {
      // Tooltips read the exact value; fixed decimals when the author set them.
      const d = style?.valueDecimals;
      return d === undefined
        ? num.toLocaleString()
        : num.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
    }
  }
}

function valueFormatForSeries(config: ChartConfig, seriesName?: string): ChartValueFormat | undefined {
  // Series may be shown with a humanised name ("Total Principal Amount") while formats are
  // keyed by the raw field ("total_principal_amount"): match either.
  const seriesFormat = seriesName
    ? config.metricFormats?.[seriesName] ??
      Object.entries(config.metricFormats || {}).find(([k]) => columnHeaderFromKey(k) === seriesName)?.[1]
    : undefined;
  const metricFormats = config.metricFormats ? Object.values(config.metricFormats) : [];
  const format = seriesFormat || (metricFormats.length === 1 ? metricFormats[0] : undefined) || config.valueFormat;
  return format && format !== 'auto' ? format : undefined;
}

export const buildChartOptions = (type: string, data: ChartData, config: Partial<ChartConfig> = {}): any => {
  if (type === 'pie' || type === 'donut') {
    const max = (config as { pieMaxSlices?: number }).pieMaxSlices;
    data = groupSmallSlices(
      data,
      typeof max === 'number' ? max : DEFAULT_PIE_MAX_SLICES,
      (config as { __otherLabel?: string }).__otherLabel || 'Other',
    );
  }
  const isDesigner = (config as any).isDesigner;
  const isDashboardWidget = (config as any).isDashboardWidget ?? !isDesigner;
  // Merge with defaults
  const finalConfig: ChartConfig = { 
    ...DEFAULT_CHART_CONFIG, 
    ...config,
    // Automatically boost font sizes in designer mode if not explicitly set
    axisLabelFontSize: config.axisLabelFontSize ?? (isDesigner ? 12.5 : 11),
    legendFontSize: config.legendFontSize ?? (isDesigner ? 13.5 : 12),
    vAxisFontSize: config.vAxisFontSize ?? (isDesigner ? 12.5 : 11),
    hAxisFontSize: config.hAxisFontSize ?? (isDesigner ? 12.5 : 11),
    ...( { isDashboardWidget } as Partial<ChartConfig> ),
  };

  // Auto-detect axis labels for scatter charts
  if (type === 'scatter') {
    // "Sum of total_usd" → "Sum of Total Usd": the server names axes by column.
    const readable = (label?: string) =>
      label ? label.replace(/^(\w+) of (\S+)$/, (_, agg, col) => `${agg} of ${columnHeaderFromKey(col)}`).replace(/^([a-z0-9_]+)$/, (col) => columnHeaderFromKey(col)) : label;
    if (!finalConfig.xAxisLabel && (data as any).xAxisLabel) finalConfig.xAxisLabel = readable((data as any).xAxisLabel);
    if (!finalConfig.yAxisLabel && (data as any).yAxisLabel) finalConfig.yAxisLabel = readable((data as any).yAxisLabel);

    if (data.series && data.series.length > 0) {
      const firstSeries = data.series[0];
      const seriesName = firstSeries?.name;
      if (seriesName && seriesName.includes(' vs ')) {
        const [xName, yName] = seriesName.split(' vs ');
        if (!finalConfig.xAxisLabel) finalConfig.xAxisLabel = xName;
        if (!finalConfig.yAxisLabel) finalConfig.yAxisLabel = yName;
      }
    }
  }

  // Calculate total number of categorical items to ensure unique colors
  const seriesCount = (data.series?.length || 0) + (data.secondarySeries?.length || 0);
  // If only one series, check if it's colored by data (like a single series bar chart)
  const perCategoryColors =
    ['pie', 'donut', 'funnel', 'scatter'].includes(type) ||
    (type === 'bar' && (config as { varyColors?: boolean }).varyColors === true);
  const isSingleSeriesCategorical = seriesCount <= 1 && data.x && data.x.length > 0 && perCategoryColors;
  const colorCount = isSingleSeriesCategorical ? data.x.length : Math.max(seriesCount, 1);

  // Resolve palette: widget override → dashboard default → brand palette
  const paletteName = resolveChartPaletteId(
    (config as any).colorPalette,
    (config as any).dashboardDefaultPalette,
  );
  const effectivePalette = paletteName === 'custom' ? 'default' : paletteName;
  let chartColors = getColorsFromPalette(effectivePalette, colorCount);

  // Beyond curated 20, extend via golden-angle (getColorsFromPalette) — keep brand default
  // instead of switching to spectrum for mid-size category counts.

  // If a custom generated palette is picked, use it
  if (
    paletteName === 'custom' &&
    (config as any).customPalette &&
    Array.isArray((config as any).customPalette) &&
    (config as any).customPalette.length > 0
  ) {
    chartColors = (config as any).customPalette;
  } else if ((config as any).customColor) {
    // Fallback to primary color injection
    const custom = (config as any).customColor;
    chartColors = [custom, ...chartColors.filter((c) => c !== custom)];
  }

  // Tooltip titles read like the axis ("Jun 2024", "Yes"), never a raw timestamp.
  const categoryName = (() => {
    const fmt = makeCategoryLabelFormatter(
      data?.x as unknown[],
      undefined,
      (config as { __booleanLabels?: { yes: string; no: string } }).__booleanLabels,
    );
    return (v: unknown) => (v == null ? '' : fmt(v));
  })();

  // Enhanced tooltip with better number formatting
  const appendTooltipToBody = isDashboardWidget || Boolean((finalConfig as any).isDesigner);
  let tooltipConfig: any = getBaseTooltipConfig(type, { appendToBody: appendTooltipToBody });
  const isPercentStacked =
    (type === 'bar' && finalConfig.barStackMode === 'stacked-100') ||
    ((type === 'line' || type === 'area') && finalConfig.lineStackMode === 'stacked-100');

  if (type === 'pie' || type === 'donut') {
    // Calculate total for percentage — fall back to series[0].data when data.y is empty
    const pieY: number[] = data?.y?.length ? data.y : (data?.series?.[0]?.data || []);
    const total = pieY.reduce((sum: number, val: number) => sum + (val || 0), 0);
    tooltipConfig = {
      ...tooltipConfig,
      formatter: (params: any) => {
        const percentage = total > 0 ? ((params.value / total) * 100).toFixed(2) : '0.00';
        const rawValue = typeof params.value === 'number'
          ? fmtVal(params.value, valueFormatForSeries(finalConfig, params.seriesName), finalConfig)
          : params.value;
        const marker = params.marker || '';
        return `${marker} <strong>${params.name}</strong><br/>Value: ${rawValue}<br/>Share: ${percentage}%`;
      },
    };
  } else if (type === 'scatter') {
    tooltipConfig = {
      ...tooltipConfig,
      trigger: 'item',
      formatter: (params: any) => {
        const item = Array.isArray(params) ? params[0] : params;
        if (!item || !item.data) return '';

        const xVal = item.data[0];
        const yVal = item.data[1];
        const xLabel = finalConfig.xAxisLabel || 'X';
        const yLabel = finalConfig.yAxisLabel || 'Y';
        const xStr = typeof xVal === 'number' ? xVal.toLocaleString() : (xVal ?? '');
        const yStr = typeof yVal === 'number' ? yVal.toLocaleString() : (yVal ?? '');

        return `<strong>${item.seriesName || ''}</strong><br/>
                ${xLabel}: ${xStr}<br/>
                ${yLabel}: ${yStr}`;
      },
    };
  } else if (isPercentStacked) {
    // Enhanced tooltip for 100% stacked charts - show both percentage and raw values
    tooltipConfig = {
      ...tooltipConfig,
      formatter: (params: any) => {
        if (Array.isArray(params) && params.length > 0) {
          // Multiple series for stacked charts
          let tooltip = `<strong>${categoryName(params[0].name)}</strong><br/>`;
          // Calculate totals for percentage calculation from original raw data
          const seriesData = data.series || [];
          const dataIndex = params[0].dataIndex;
          const rawTotal = seriesData.reduce((sum, series) => {
            const val = series.data?.[dataIndex] || 0;
            return sum + (typeof val === 'number' ? val : 0);
          }, 0);

          params.forEach((param: any) => {
            const rawValue = seriesData.find((s) => s.name === param.seriesName)?.data?.[dataIndex] || 0;
            const percentage = rawTotal > 0 ? ((rawValue / rawTotal) * 100).toFixed(2) : '0.00';
            const formattedRawValue = typeof rawValue === 'number'
              ? fmtVal(rawValue, valueFormatForSeries(finalConfig, param.seriesName), finalConfig)
              : rawValue;
            tooltip += `${param.marker || ''} ${param.seriesName || ''}: ${formattedRawValue} (${percentage}%)<br/>`;
          });

          // Add total line for better context
          const formattedTotal = typeof rawTotal === 'number' ? rawTotal.toLocaleString() : rawTotal;
          tooltip += `<br/><strong>Total: ${formattedTotal}</strong>`;
          return tooltip;
        } else if (params && !Array.isArray(params)) {
          // Single series
          const displayValue = typeof params.value === 'number' ? params.value.toFixed(2) : (params.value ?? '');
          return `<strong>${params.name || ''}</strong><br/>${params.marker || ''} ${params.seriesName || ''}: ${displayValue}%`;
        }
        return '';
      },
    };
  } else {
    // Enhanced tooltip for other chart types — respect valueFormat if set
    tooltipConfig = {
      ...tooltipConfig,
      formatter: (params: any) => {
        if (Array.isArray(params) && params.length > 0) {
          let tooltip = `<strong>${categoryName(params[0].name)}</strong><br/>`;
          params.forEach((param: any) => {
            const rawValue = typeof param.value === 'number'
              ? fmtVal(param.value, valueFormatForSeries(finalConfig, param.seriesName), finalConfig)
              : (param.value ?? '');
            tooltip += `${param.marker || ''} ${param.seriesName || ''}: ${rawValue}<br/>`;
          });
          return tooltip;
        } else if (params && !Array.isArray(params)) {
          const rawValue = typeof params.value === 'number'
            ? fmtVal(params.value, valueFormatForSeries(finalConfig, params.seriesName), finalConfig)
            : (params.value ?? '');
          return `<strong>${categoryName(params.name)}</strong><br/>${params.marker || ''} ${params.seriesName || ''}: ${rawValue}`;
        }
        return '';
      },
    };
  }

  const seriesRenderData =
    type === 'bar' && finalConfig.barChartType === 'horizontal'
      ? orientDataForHorizontalBar(data)
      : data;

  const series = buildSeriesForType(type, seriesRenderData, finalConfig, chartColors);
  let seriesArray = Array.isArray(series) ? series : [series];
  // Series named after a raw SQL alias ("total_principal_amount") read as words in the legend
  // and tooltip; names someone typed (with spaces) are left as they are.
  seriesArray = seriesArray.map((s: any) =>
    s && typeof s.name === 'string' && /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+$/.test(s.name)
      ? { ...s, name: columnHeaderFromKey(s.name) }
      : s,
  );

  // ─── Legend series sort & limit ───────────────────────────────────────────
  const legendSort: string | undefined = (config as any).legendSort;   // 'asc' | 'desc' | undefined
  const legendLimit: number | undefined = (config as any).legendLimit; // positive int | undefined

  if ((legendSort || legendLimit) && seriesArray.length > 1) {
    // Multi-series (grouped): sort/limit by sum of each series' data values
    let sorted = [...seriesArray].map((s) => ({
      s,
      total: Array.isArray(s.data) ? s.data.reduce((acc: number, v: unknown) => acc + (Number(v) || 0), 0) : 0,
    }));
    if (legendSort === 'asc') sorted.sort((a, b) => a.total - b.total);
    else if (legendSort === 'desc') sorted.sort((a, b) => b.total - a.total);
    if (legendLimit && legendLimit > 0) sorted = sorted.slice(0, legendLimit);
    seriesArray = sorted.map((x) => x.s);
  }

  // ─── Reference lines & trend lines ────────────────────────────────────────
  const supportsMarkLines = ['bar', 'line', 'area', 'scatter', 'waterfall'].includes(type);
  if (supportsMarkLines && seriesArray.length > 0) {
    const markLineData: any[] = [];
    /** Prefer data.y; fall back to first series (newer API often omits top-level y). */
    const resolveYValues = (): number[] => {
      const fromY = (data.y || []).map(Number).filter((v: number) => !isNaN(v));
      if (fromY.length > 0) return fromY;
      const fromSeries = (data.series?.[0]?.data || []).map(Number).filter((v: number) => !isNaN(v));
      if (fromSeries.length > 0) return fromSeries;
      // Multi-series: sum values per category index for overlays
      const series = data.series || [];
      if (series.length === 0) return [];
      const len = Math.max(...series.map((s) => (s.data || []).length), 0);
      const sums: number[] = [];
      for (let i = 0; i < len; i++) {
        let sum = 0;
        let n = 0;
        for (const s of series) {
          const v = Number(s.data?.[i]);
          if (!isNaN(v)) {
            sum += v;
            n += 1;
          }
        }
        if (n > 0) sums.push(sum);
      }
      return sums;
    };
    const allY = resolveYValues();
    const xCats = data.x || [];

    // Configurable reference lines (array of { value, label, color, type })
    // Lines sit on the value axis: Y, or X on a horizontal bar. A scatter line can name its axis.
    const valueAxisKey = type === 'bar' && finalConfig.barChartType === 'horizontal' ? 'xAxis' : 'yAxis';
    const refLines: any[] = (config as any).referenceLines || [];
    refLines.forEach((ref: any) => {
      if (ref.value != null && Number.isFinite(Number(ref.value))) {
        const axisKey = type === 'scatter' && ref.axis === 'x' ? 'xAxis' : valueAxisKey;
        const shown = fmtVal(ref.value, valueFormatForSeries(finalConfig), finalConfig);
        markLineData.push({
          [axisKey]: Number(ref.value),
          name: ref.label || '',
          lineStyle: { color: ref.color || '#faad14', type: ref.style || 'dashed', width: 1.5 },
          label: { formatter: ref.label ? `${ref.label}: ${shown}` : shown, position: 'insideEndTop', fontSize: 11, ...MARK_LABEL },
        });
      }
    });

    // Auto average line
    if ((config as any).showAverageLine && allY.length > 0) {
      const avg = allY.reduce((a: number, b: number) => a + b, 0) / allY.length;
      markLineData.push({
        [valueAxisKey]: avg,
        name: 'Avg',
        lineStyle: { color: '#52c41a', type: 'dashed', width: 1.5 },
        label: { formatter: `Avg: ${fmtVal(avg, valueFormatForSeries(finalConfig), finalConfig)}`, position: 'insideEndTop', fontSize: 11, ...MARK_LABEL },
      });
    }

    // Trend as a markLine segment (avoids a phantom series that races tooltip getRawIndex)
    if ((config as any).showTrendLine && ['line', 'area', 'scatter', 'bar'].includes(type) && allY.length >= 2) {
      const n = allY.length;
      const xArr = allY.map((_: number, i: number) => i);
      const sumX = xArr.reduce((a: number, b: number) => a + b, 0);
      const sumY = allY.reduce((a: number, b: number) => a + b, 0);
      const sumXY = xArr.reduce((s: number, x: number, i: number) => s + x * allY[i], 0);
      const sumX2 = xArr.reduce((s: number, x: number) => s + x * x, 0);
      const denom = n * sumX2 - sumX * sumX || 1;
      const m = (n * sumXY - sumX * sumY) / denom;
      const b0 = (sumY - m * sumX) / n;
      const yStart = m * 0 + b0;
      const yEnd = m * (n - 1) + b0;
      const xStart = xCats[0] ?? 0;
      const xEnd = xCats[n - 1] ?? n - 1;
      markLineData.push([
        {
          coord: [xStart, yStart],
          symbol: 'none',
          lineStyle: { color: '#722ed1', type: 'dashed', width: 2 },
        },
        {
          coord: [xEnd, yEnd],
          symbol: 'none',
          name: 'Trend',
          label: {
            show: true,
            formatter: 'Trend',
            position: 'insideEndTop',
            fontSize: 11,
            color: '#722ed1',
          },
          lineStyle: { color: '#722ed1', type: 'dashed', width: 2 },
        },
      ]);
    }

    if (markLineData.length > 0 && seriesArray[0]) {
      seriesArray[0] = {
        ...seriesArray[0],
        markLine: {
          silent: true,
          symbol: ['none', 'none'],
          animation: false,
          data: markLineData,
        },
      };
    }

    // ─── Anomaly highlighting via IQR (fallback: modified z-score) ─────────
    if ((config as any).showAnomalies && ['line', 'area', 'bar', 'scatter'].includes(type) && allY.length >= 3) {
      const sorted = [...allY].sort((a, b) => a - b);
      const q1 = sorted[Math.floor(sorted.length * 0.25)];
      const q3 = sorted[Math.floor(sorted.length * 0.75)];
      const iqr = q3 - q1;
      let lo = q1 - 1.5 * iqr;
      let hi = q3 + 1.5 * iqr;

      // When IQR is flat (few distinct values), fall back to mean ± 2σ
      if (iqr === 0 || !Number.isFinite(iqr)) {
        const mean = allY.reduce((a, b) => a + b, 0) / allY.length;
        const variance = allY.reduce((a, v) => a + (v - mean) ** 2, 0) / allY.length;
        const sd = Math.sqrt(variance);
        lo = mean - 2 * (sd || Math.abs(mean) * 0.01 || 1);
        hi = mean + 2 * (sd || Math.abs(mean) * 0.01 || 1);
      }

      const isCategoryX = type !== 'scatter';
      const markPointData = allY
        .map((v: number, i: number) => {
          if (!(v < lo || v > hi)) return null;
          if (isCategoryX) {
            return {
              name: 'Outlier',
              xAxis: xCats[i] ?? i,
              yAxis: v,
              value: v,
            };
          }
          return {
            name: 'Outlier',
            coord: [xCats[i] ?? i, v],
            value: v,
          };
        })
        .filter(Boolean);

      if (markPointData.length > 0 && seriesArray[0]) {
        seriesArray[0] = {
          ...seriesArray[0],
          markPoint: {
            silent: true,
            animation: false,
            data: markPointData,
            symbol: 'circle',
            symbolSize: 12,
            itemStyle: { color: '#ff4d4f', opacity: 0.85 },
            label: { show: false },
            tooltip: {
              formatter: (p: any) => {
                const val = Array.isArray(p?.value) ? p.value[p.value.length - 1] : p?.value;
                return `<strong>Outlier</strong><br/>Value: ${fmtVal(val, valueFormatForSeries(finalConfig, p?.seriesName), finalConfig)}`;
              },
            },
          },
        };
      }
    }
  }

  // Refine scatter tooltip based on number of series
  if (type === 'scatter') {
    const showSeriesName = seriesArray.length > 1;
    tooltipConfig = {
      ...tooltipConfig,
      formatter: (params: any) => {
        const item = Array.isArray(params) ? params[0] : params;
        if (!item || !item.data) return '';

        const xVal = item.data[0];
        const yVal = item.data[1];
        const xLabel = finalConfig.xAxisLabel || 'X';
        const yLabel = finalConfig.yAxisLabel || 'Y';
        const xStr = typeof xVal === 'number' ? fmtVal(xVal, finalConfig.valueFormat, finalConfig) : (xVal ?? '');
        const yStr = typeof yVal === 'number' ? fmtVal(yVal, valueFormatForSeries(finalConfig), finalConfig) : (yVal ?? '');
        const esc = (v: unknown) => String(v ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);
        // The dot's own name ("Dot for each") leads; the colour group follows when there are several.
        const dotName = item.data[3] != null ? `<strong>${esc(item.data[3])}</strong><br/>` : '';
        const seriesHeader = showSeriesName ? (dotName ? `${esc(item.seriesName)}<br/>` : `<strong>${esc(item.seriesName)}</strong><br/>`) : '';
        return `${dotName}${seriesHeader}${esc(xLabel)}: ${esc(xStr)}<br/>${esc(yLabel)}: ${esc(yStr)}`;
      },
    };
  }

  const baseOptions: any = {
    animation: true,
    stateAnimation: { duration: 200, easing: 'cubicOut' },
    backgroundColor: finalConfig.backgroundColor || 'transparent',
    color: chartColors,
    tooltip: tooltipConfig,
    legend: getBaseLegendConfig(
      (finalConfig.showLegend ?? true) && (type !== 'scatter' || seriesArray.length > 1),
      type,
      {
        ...finalConfig,
        legendFontSize: finalConfig.legendFontSize ?? (isDashboardWidget ? 11 : isDesigner ? 13.5 : 12),
      }
    ),
    series: seriesArray,
  };

  // Formatting shared by the extended charts: compact on the chart, exact in tooltips.
  const labelFmt = (v: number) => formatByValueFormat(v, valueFormatForSeries(finalConfig), finalConfig);
  const tipFmt = (v: number) => fmtVal(v, valueFormatForSeries(finalConfig), finalConfig);
  const chartText: ChartText = { ...DEFAULT_CHART_TEXT, ...((config as { __chartText?: Partial<ChartText> }).__chartText || {}) };

  const nonCartesianTypes = ['pie', 'donut', 'funnel', 'heatmap', 'sankey', 'treemap'];
  if (type === 'pie' || type === 'donut') {
    const legendPos = legendSide(finalConfig);
    const { center } = getPieLayout(legendPos, isDashboardWidget);
    baseOptions.series = seriesArray.map((s: { center?: string[]; radius?: string | string[] }) => ({
      ...s,
      center: s.center ?? center,
    }));
  }

  if (!nonCartesianTypes.includes(type)) {
    baseOptions.grid = getBaseGridConfig(finalConfig, data);

    // Special handling for 100% stacked charts (both bar and line charts)
    const isPercentStacked =
      (type === 'bar' && finalConfig.barStackMode === 'stacked-100') ||
      ((type === 'line' || type === 'area') && finalConfig.lineStackMode === 'stacked-100');
    const isHorizontalBar = type === 'bar' && finalConfig.barChartType === 'horizontal';

    // ECharts category index 0 is at the *bottom* for horizontal bars. Reverse so
    // SQL ORDER BY / sortBy places the first row at the top (industry default).
    // Series were already built from oriented data above — axes must match.
    const orientedData =
      type === 'bar' && finalConfig.barChartType === 'horizontal'
        ? orientDataForHorizontalBar(data)
        : data;

    // Configure X-axis with percentage support for horizontal stacked charts
    baseOptions.xAxis = [
      {
        ...getXAxisConfig(orientedData, finalConfig, type),
      },
    ];

    // Support dual Y-axes if secondary series exist (including area charts)
    const hasSecondary = orientedData.secondarySeries && orientedData.secondarySeries.length > 0;
    // const isHorizontalBar = type === 'bar' && finalConfig.barChartType === 'horizontal';

    if (hasSecondary) {
      // For bar charts, only show Y-axis labels for combo-line type
      const shouldShowYAxisLabels =
        type === 'bar'
          ? finalConfig.showYAxisLegend && finalConfig.barChartType === 'combo-line'
          : finalConfig.showYAxisLegend;

      const primaryName = shouldShowYAxisLabels ? (config.yAxisLabel !== undefined ? config.yAxisLabel : orientedData.series?.[0]?.name || '') : '';
      const secondaryName = shouldShowYAxisLabels ? (config.yAxisSecondaryLabel !== undefined ? config.yAxisSecondaryLabel : orientedData.secondarySeries?.[0]?.name || '') : '';

      // For horizontal bar charts, avoid duplicate category axes on both sides
      if (isHorizontalBar && finalConfig.barChartType !== 'combo-line') {
        // Only use single Y-axis for horizontal bar charts (unless it's combo-line)
        baseOptions.yAxis = [
          {
            ...getYAxisConfig(finalConfig, orientedData),
            name: primaryName,
          },
        ];
      } else {
        baseOptions.yAxis = [
          {
            ...getYAxisConfig(finalConfig, orientedData),
            name: primaryName,
          },
          {
            ...getYAxisConfig(finalConfig, orientedData),
            name: secondaryName,
            position: 'right',
            splitLine: { show: false },
            // For horizontal bar combo-line, secondary axis should be value type (for lines)
            // For 100% stacked charts, both axes should have 0-100 range
            ...(isHorizontalBar && finalConfig.barChartType === 'combo-line' ? { type: 'value', data: undefined } : {}),
            ...(isPercentStacked && !isHorizontalBar
              ? {
                  min: 0,
                  max: 100,
                }
              : {}),
          },
        ];
      }
    } else {
      baseOptions.yAxis = [
        {
          ...getYAxisConfig(finalConfig, orientedData),
        },
      ];
    }
  } else if (type === 'heatmap') {
    // ... heatmap config ...
    const xLabels = Array.from(new Set((data.x || []).map(String)));
    const yLabels = Array.from(new Set((data.group_field || ['Value']).map(String)));

    baseOptions.grid = getBaseGridConfig(finalConfig, data);
    baseOptions.xAxis = [
      {
        type: 'category',
        data: xLabels,
        splitArea: { show: false },
        axisLabel: { color: CHART_COLORS.text.secondary, fontSize: 11 },
      },
    ];
    baseOptions.yAxis = [
      {
        type: 'category',
        data: yLabels,
        splitArea: { show: false },
        axisLabel: { color: CHART_COLORS.text.secondary, fontSize: 11 },
      },
    ];
    const scale = heatmapScale(primaryValues(data), labelFmt);
    baseOptions.visualMap = {
      min: scale.min,
      max: scale.max,
      // Plain end labels, no drag handles: handles collide with the labels on small cards.
      calculable: false,
      formatter: scale.formatter,
      textStyle: { color: CHART_COLORS.text.secondary, fontSize: 11 },
      itemHeight: 120,
      orient: 'horizontal',
      left: 'center',
      bottom: 0,
      inRange: {
        color: [
          (config as any).colorFrom || '#e0f3f8',
          (config as any).colorMid || CHART_COLORS.primary,
          (config as any).colorTo || '#004a4d',
        ],
      },
    };
    baseOptions.grid = { ...(baseOptions.grid as object), bottom: 44, containLabel: true };
    baseOptions.legend = { show: false }; // the colour scale is the legend
    baseOptions.series = (baseOptions.series as Array<Record<string, unknown>>).map((sr) => ({
      ...sr,
      label: {
        ...(sr.label as object),
        color: '#ffffff',
        textBorderColor: 'rgba(0,0,0,0.45)',
        textBorderWidth: 2,
        formatter: (p: { value: number[] }) => labelFmt(Number(p.value?.[2])),
      },
    }));
    baseOptions.tooltip = {
      ...(baseOptions.tooltip as object),
      trigger: 'item',
      formatter: (p: { value: number[] }) => {
        const [xi, yi, v] = p.value || [];
        return `${xLabels[xi] ?? ''} · ${yLabels[yi] ?? ''}<br/><strong>${tipFmt(Number(v))}</strong>`;
      },
    };
  }

  // ─── Sankey ───────────────────────────────────────────────────────────────
  if (type === 'sankey') {
    const parts = sankeyParts(data, chartColors, tipFmt, chartText);
    Object.assign(baseOptions, parts, { tooltip: { ...(baseOptions.tooltip as object), ...(parts.tooltip as object) } });
    delete baseOptions.xAxis;
    delete baseOptions.yAxis;
    delete baseOptions.grid;
    if (['line', 'area', 'bar'].includes(type) && Array.isArray(baseOptions.series) && baseOptions.series.length > 0) {
    const rawY = (data.y || data.series?.[0]?.data || []).map(Number).filter((v: number) => !isNaN(v));
    const rawX = (data.x || data.categories || []).map(String);
    applyAnalyticsOverlays(baseOptions, rawY, rawX, finalConfig as Record<string, any>);
  }

  return finalizeChartOptions(baseOptions, finalConfig, type);
  }

  // ─── Histogram ────────────────────────────────────────────────────────────
  if (type === 'histogram') {
    const { categories, ...parts } = histogramParts(data, chartColors[0], labelFmt, chartText);
    const labels = categories as string[];
    baseOptions.xAxis = [{ ...getXAxisConfig({ ...data, x: labels }, finalConfig, 'bar'), data: labels }];
    // Counts of rows: whole numbers, never the measured column's currency or percent format.
    const yBase = getYAxisConfig(finalConfig, data) as { axisLabel?: object };
    baseOptions.yAxis = [{
      ...yBase,
      minInterval: 1,
      axisLabel: { ...(yBase.axisLabel || {}), formatter: (v: number) => formatByValueFormat(v, 'compact') },
    }];
    Object.assign(baseOptions, parts, { tooltip: { ...(baseOptions.tooltip as object), ...(parts.tooltip as object) } });
    if (finalConfig.showDataLabel) {
      (baseOptions.series as Array<Record<string, unknown>>)[0].label = { show: true, position: 'top', fontSize: 11, color: CHART_COLORS.text.secondary };
    }
    if (['line', 'area', 'bar'].includes(type) && Array.isArray(baseOptions.series) && baseOptions.series.length > 0) {
    const rawY = (data.y || data.series?.[0]?.data || []).map(Number).filter((v: number) => !isNaN(v));
    const rawX = (data.x || data.categories || []).map(String);
    applyAnalyticsOverlays(baseOptions, rawY, rawX, finalConfig as Record<string, any>);
  }

  return finalizeChartOptions(baseOptions, finalConfig, type);
  }

  // ─── Funnel: each stage's share of the top one ────────────────────────────
  if (type === 'funnel' && Array.isArray(baseOptions.series) && baseOptions.series[0]) {
    const f = funnelLabels(data, labelFmt, chartText);
    const first = baseOptions.series[0] as Record<string, unknown>;
    // Labels outside with leader lines: small stages are too narrow to hold text.
    baseOptions.series = [{
      ...first,
      data: f.data,
      width: '62%',
      left: '6%',
      label: { ...(first.label as object), ...(f.label as object), position: 'right', color: CHART_COLORS.text.secondary },
      labelLine: { show: true, length: 12, lineStyle: { width: 1 } },
    }];
    baseOptions.legend = { ...(baseOptions.legend as object), show: false }; // each stage is labelled
    baseOptions.tooltip = { ...(baseOptions.tooltip as object), ...(f.tooltip as object) };
  }

  // ─── Gauge chart ──────────────────────────────────────────────────────────
  if (type === 'gauge') {
    const gaugeValue = typeof data.value !== 'undefined' ? Number(data.value)
      : Array.isArray(data.y) && data.y.length > 0 ? Number(data.y[0])
      : Array.isArray(data.series) && data.series[0]?.data?.length > 0 ? Number(data.series[0].data[0])
      : 0;
    const gaugeMin = (config as any).gaugeMin ?? 0;
    const gaugeMax = (config as any).gaugeMax ?? 100;
    const gaugeName = (config as any).gaugeLabel || '';
    const gaugeUnit = (config as any).gaugeUnit || '';
    const targetValue = (config as any).gaugeTarget;

    baseOptions.series = [{
      type: 'gauge',
      min: gaugeMin,
      max: gaugeMax,
      startAngle: 200,
      endAngle: -20,
      radius: '85%',
      center: ['50%', '60%'],
      progress: { show: true, width: 18, itemStyle: { color: chartColors[0] } },
      axisLine: { lineStyle: { width: 18, color: [[1, 'rgba(0,0,0,0.06)']] } },
      pointer: { show: true, length: '60%', width: 6 },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: { fontSize: 11, color: CHART_COLORS.text.secondary, distance: 25 },
      anchor: { show: true, size: 14, itemStyle: { color: chartColors[0] } },
      detail: {
        valueAnimation: true,
        fontSize: 22,
        fontWeight: 700,
        color: chartColors[0],
        formatter: (v: number) => `${v.toLocaleString()}${gaugeUnit}`,
        offsetCenter: [0, '25%'],
      },
      title: { show: !!gaugeName, offsetCenter: [0, '45%'], fontSize: 12, color: CHART_COLORS.text.secondary },
      data: [{ value: gaugeValue, name: gaugeName }],
      ...(targetValue != null ? {
        markLine: { data: [{ xAxis: targetValue }], silent: true, lineStyle: { color: '#faad14', type: 'dashed' } }
      } : {}),
    }];
    delete baseOptions.xAxis;
    delete baseOptions.yAxis;
    delete baseOptions.grid;
    if (['line', 'area', 'bar'].includes(type) && Array.isArray(baseOptions.series) && baseOptions.series.length > 0) {
    const rawY = (data.y || data.series?.[0]?.data || []).map(Number).filter((v: number) => !isNaN(v));
    const rawX = (data.x || data.categories || []).map(String);
    applyAnalyticsOverlays(baseOptions, rawY, rawX, finalConfig as Record<string, any>);
  }

  return finalizeChartOptions(baseOptions, finalConfig, type);
  }

  // ─── Treemap ──────────────────────────────────────────────────────────────
  if (type === 'treemap') {
    // Prefer x/y when both are present; fall back to series[0] when y is empty
    // (data.y is deprecated; the series fallback was previously dead code because
    //  data.x is always an array per the ChartData interface)
    const treemapData = Array.isArray(data.x) && data.y?.length
      ? data.x.map((name: string, i: number) => ({ name: String(name), value: Number(data.y?.[i] ?? 0) }))
      : Array.isArray(data.series) && data.series[0] && Array.isArray(data.series[0].data)
        ? data.series[0].data.map((v: number, i: number) => ({ name: String(data.categories?.[i] ?? data.x?.[i] ?? i), value: Number(v) }))
        : [];
    const t = treemapLabels(treemapData.map((d) => d.value), labelFmt, chartText);
    baseOptions.series = [{
      type: 'treemap',
      roam: false,
      nodeClick: false,
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      label: t.label,
      itemStyle: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', gapWidth: 2 },
      // One colour per box, from the chart's palette (not ECharts' default level colours).
      data: treemapData.map((d, i) => ({ ...d, itemStyle: { color: chartColors[i % chartColors.length] } })),
      breadcrumb: { show: false },
    }];
    baseOptions.tooltip = { ...(baseOptions.tooltip as object), ...(t.tooltip as object) };
    baseOptions.legend = { show: false };
    delete baseOptions.xAxis;
    delete baseOptions.yAxis;
    delete baseOptions.grid;
    if (['line', 'area', 'bar'].includes(type) && Array.isArray(baseOptions.series) && baseOptions.series.length > 0) {
    const rawY = (data.y || data.series?.[0]?.data || []).map(Number).filter((v: number) => !isNaN(v));
    const rawX = (data.x || data.categories || []).map(String);
    applyAnalyticsOverlays(baseOptions, rawY, rawX, finalConfig as Record<string, any>);
  }

  return finalizeChartOptions(baseOptions, finalConfig, type);
  }

  // ─── Waterfall chart ──────────────────────────────────────────────────────
  if (type === 'waterfall') {
    const { categories, ...parts } = waterfallParts(
      data,
      {
        up: chartColors[0],
        down: (config as { waterfallDecreaseColor?: string }).waterfallDecreaseColor || '#e5534b',
        total: (config as { waterfallTotalColor?: string }).waterfallTotalColor || CHART_COLORS.text.secondary,
      },
      labelFmt,
      chartText,
      {
        showTotal: (config as { waterfallShowTotal?: boolean }).waterfallShowTotal !== false,
        showLabels: finalConfig.showDataLabel === true,
      },
    );
    const labels = categories as string[];
    baseOptions.xAxis = [{ ...getXAxisConfig({ ...data, x: labels }, finalConfig, 'bar'), data: labels }];
    baseOptions.yAxis = [{ ...getYAxisConfig(finalConfig, data) }];
    Object.assign(baseOptions, parts, { tooltip: { ...(baseOptions.tooltip as object), ...(parts.tooltip as object) } });
    baseOptions.legend = {
      ...(baseOptions.legend as object),
      show: finalConfig.showLegend ?? true,
      data: (parts.series as Array<{ name: string }>).map((x) => x.name),
    };
    if (['line', 'area', 'bar'].includes(type) && Array.isArray(baseOptions.series) && baseOptions.series.length > 0) {
    const rawY = (data.y || data.series?.[0]?.data || []).map(Number).filter((v: number) => !isNaN(v));
    const rawX = (data.x || data.categories || []).map(String);
    applyAnalyticsOverlays(baseOptions, rawY, rawX, finalConfig as Record<string, any>);
  }

  return finalizeChartOptions(baseOptions, finalConfig, type);
  }

  // ─── Bullet chart ─────────────────────────────────────────────────────────
  // Actual vs target per row over bands measured as a share of that row's target.
  if (type === 'bullet') {
    const c = config as {
      bulletThresholdWarn?: number;
      bulletThresholdOk?: number;
      bulletMax?: number;
      bulletTarget?: number;
      bulletActualLabel?: string;
    };
    const { categories, valueMax, ...parts } = bulletParts(data, chartColors[0], labelFmt, chartText, {
      warnPct: c.bulletThresholdWarn ?? 60,
      okPct: c.bulletThresholdOk ?? 80,
      max: c.bulletMax,
      fixedTarget: c.bulletTarget,
      actualLabel: c.bulletActualLabel,
    });
    baseOptions.xAxis = [{
      type: 'value',
      min: 0,
      max: valueMax as number,
      axisLabel: { color: CHART_COLORS.text.secondary, fontSize: 11, formatter: (v: number) => labelFmt(v) },
      splitLine: { lineStyle: { color: 'rgba(128,128,128,0.12)' } },
    }];
    baseOptions.yAxis = [{
      type: 'category',
      data: categories as string[],
      inverse: true, // first row on top, as in a table
      axisLabel: { color: CHART_COLORS.text.secondary, fontSize: 12 },
      axisTick: { show: false },
    }];
    Object.assign(baseOptions, parts, { tooltip: { ...(baseOptions.tooltip as object), ...(parts.tooltip as object) } });
    baseOptions.grid = { ...(baseOptions.grid as object || {}), left: 8, right: 56, top: 12, bottom: 24, containLabel: true };
    if (['line', 'area', 'bar'].includes(type) && Array.isArray(baseOptions.series) && baseOptions.series.length > 0) {
    const rawY = (data.y || data.series?.[0]?.data || []).map(Number).filter((v: number) => !isNaN(v));
    const rawX = (data.x || data.categories || []).map(String);
    applyAnalyticsOverlays(baseOptions, rawY, rawX, finalConfig as Record<string, any>);
  }

  return finalizeChartOptions(baseOptions, finalConfig, type);
  }

  if (['line', 'area', 'bar'].includes(type) && Array.isArray(baseOptions.series) && baseOptions.series.length > 0) {
    const rawY = (data.y || data.series?.[0]?.data || []).map(Number).filter((v: number) => !isNaN(v));
    const rawX = (data.x || data.categories || []).map(String);
    applyAnalyticsOverlays(baseOptions, rawY, rawX, finalConfig as Record<string, any>);
  }

  return finalizeChartOptions(baseOptions, finalConfig, type);
};

/** Apply chartOptions.design on top of a fully built option (all chart types). */
function finalizeChartOptions(
  option: Record<string, unknown>,
  config: ChartConfig,
  chartType: string,
): Record<string, unknown> {
  const design = normalizeChartDesign(config.design);
  const designed = design ? compileDesignToEcharts(option, design, { chartType }) : option;
  const placed = applyValueAxisRange(
    applyDataLabelPosition(designed, chartType, config as Parameters<typeof applyDataLabelPosition>[2]),
    config as Parameters<typeof applyValueAxisRange>[1],
  );
  const texted = makeAxisTitlesClickable(
    applyAnnotations(
      applyTextStyles(placed, config as TextStyleConfig),
      (config as { annotations?: ChartAnnotation[] }).annotations,
      { dataLabels: config.showDataLabel === true },
    ),
  );
  // Single colours the author picked win over the palette and design styles.
  return applyColorOverrides(texted, (config as { colorOverrides?: ColorOverrides }).colorOverrides);
}
