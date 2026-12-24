'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import type { FeedAssetPreview, FeedItem, FeedPreviewType } from '@/services/socialFeedService';
import { chartService } from '../../dashboards/services/chartService';
import { DashboardPaletteProvider } from '@/app/(dashboard)/dashboards/widgets/DashboardPaletteContext';
import { WidgetPreview } from '../../dashboards/widgets/WidgetPreview';
import {
  CHART_COLORS,
  getBaseTooltipConfig,
  getBaseGridConfig,
  getXAxisConfig,
} from '../../dashboards/widgets/WidgetRendererConfig';
import type { ChartConfig, ChartData } from '../../dashboards/widgets/WidgetRendererConfig';
import type { WidgetInstance } from '../../dashboards/stores/useDashboardStore';
import { FeedPostViewer } from './FeedPostViewer';
import { FeedDashboardChartGrid } from './FeedDashboardChartGrid';
import { FeedPreviewEmpty } from './FeedPreviewEmpty';
import { MiniEChart } from './MiniEChart';
import { FEED_DASHBOARD_PREVIEW_MAX } from '../utils/feedDashboardPreviewLayout';
import { feedItemDisplayTitle } from '@/utils/sanitizeDisplayTitle';
import { UiText, useUiText } from '@/lib/i18n/uiText';

interface FeedPreviewVisualProps {
  item: FeedItem;
  maxPreviews?: number;
  showOverflowBadge?: boolean;
}

const PIE_COLORS = ['#1877f2', '#38bdf8', '#f59e0b', '#10b981'];
const DASHBOARD_PREVIEW_LIMIT = FEED_DASHBOARD_PREVIEW_MAX;
const INSIGHT_CHART_MIN_HEIGHT = 200;

type ChartPoint = {
  label: string;
  value: number;
};

const buildSeries = (input?: number[]): ChartPoint[] => {
  if (!Array.isArray(input) || input.length === 0) return [];
  return input.map((value, index) => ({
    label: `W${index + 1}`,
    value,
  }));
};

const normalizePreviews = (item: FeedItem): FeedAssetPreview[] => {
  if (item.asset.previews && item.asset.previews.length > 0) {
    return item.asset.previews;
  }

  const fallbackType: FeedPreviewType =
    item.asset.previewType || (item.assetType === 'dashboard' ? 'dashboard' : 'bar');
  return [{ type: fallbackType, data: item.asset.previewData }];
};

const areaGradient = (opacityTop: number, opacityBottom: number) =>
  ({
    type: 'linear',
    x: 0,
    y: 0,
    x2: 0,
    y2: 1,
    colorStops: [
      { offset: 0, color: `rgba(0, 194, 203, ${opacityTop})` },
      { offset: 1, color: `rgba(0, 194, 203, ${opacityBottom})` },
    ],
  }) as const;

/** Adapts the flat `ChartPoint[]` fallback series into the minimal shape the
 *  dashboard widget's shared axis/grid builders expect. */
const toChartData = (series: ChartPoint[]): ChartData => ({
  x: series.map((point) => point.label),
  y: series.map((point) => point.value),
});

/** Cartesian axis/grid config for line & bar mini previews — same
 *  getBaseGridConfig/getXAxisConfig the dashboard's EChartWidget uses (via
 *  ChartOptionsBuilder), just in the existing feed-preview density mode.
 *  Area charts stay on a bespoke edge-to-edge grid below: they need
 *  boundaryGap:false for the sparkline fill, which these builders don't support. */
const cartesianAxisConfig = (showAxes: boolean, compact: boolean): ChartConfig => ({
  isFeedPreview: true,
  isDashboardWidget: compact,
  showAxis: showAxes,
  showHAxisLabels: showAxes,
  showVAxisLabels: false,
  showHAxisLine: false,
  showVAxisLine: false,
  showLegend: false,
  axisLabelFontSize: 11,
});

const buildAreaOption = (series: ChartPoint[], { showAxes, showTooltip }: { showAxes: boolean; showTooltip: boolean }): EChartsOption => ({
  animation: true,
  grid: { left: 4, right: 6, top: showAxes ? 10 : 4, bottom: showAxes ? 4 : 4, containLabel: false },
  tooltip: showTooltip ? getBaseTooltipConfig('area') : undefined,
  xAxis: {
    type: 'category',
    show: showAxes,
    boundaryGap: false,
    data: series.map((s) => s.label),
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: CHART_COLORS.text.secondary, fontSize: 11 },
    splitLine: { show: false },
  },
  yAxis: { type: 'value', show: false },
  series: [
    {
      type: 'line',
      data: series.map((s) => s.value),
      smooth: true,
      symbol: 'none',
      lineStyle: { color: CHART_COLORS.primary, width: showAxes ? 2.5 : 2 },
      areaStyle: { color: areaGradient(showAxes ? 0.45 : 0.4, 0.05) },
    },
  ],
} as EChartsOption);

const buildPieOption = (series: ChartPoint[], compact: boolean, showTooltip: boolean): EChartsOption => ({
  animation: true,
  tooltip: showTooltip ? getBaseTooltipConfig('pie') : undefined,
  series: [
    {
      type: 'pie',
      radius: [compact ? '38%' : '45%', compact ? '68%' : '75%'],
      avoidLabelOverlap: false,
      itemStyle: { borderColor: CHART_COLORS.background, borderWidth: 2 },
      label: { show: false },
      data: series.map((point, idx) => ({
        name: point.label,
        value: point.value,
        itemStyle: { color: PIE_COLORS[idx % PIE_COLORS.length] },
      })),
    },
  ],
} as EChartsOption);

const buildLineOption = (series: ChartPoint[], { showAxes, showTooltip, compact }: { showAxes: boolean; showTooltip: boolean; compact: boolean }): EChartsOption => {
  const chartData = toChartData(series);
  const axisConfig = cartesianAxisConfig(showAxes, compact);
  return {
    animation: true,
    grid: getBaseGridConfig(axisConfig, chartData),
    tooltip: showTooltip ? getBaseTooltipConfig('line') : undefined,
    xAxis: getXAxisConfig(chartData, axisConfig, 'line'),
    yAxis: { type: 'value', show: false },
    series: [
      {
        type: 'line',
        data: chartData.y,
        smooth: true,
        symbol: compact ? 'none' : 'circle',
        symbolSize: 6,
        showSymbol: !compact,
        lineStyle: { color: CHART_COLORS.primary, width: compact ? 2 : 3 },
        itemStyle: { color: CHART_COLORS.primary, borderColor: CHART_COLORS.background, borderWidth: 2 },
      },
    ],
  } as EChartsOption;
};

const buildBarOption = (series: ChartPoint[], { showAxes, showTooltip }: { showAxes: boolean; showTooltip: boolean }): EChartsOption => {
  const chartData = toChartData(series);
  const axisConfig = cartesianAxisConfig(showAxes, !showAxes);
  return {
    animation: true,
    grid: getBaseGridConfig(axisConfig, chartData),
    tooltip: showTooltip ? getBaseTooltipConfig('bar') : undefined,
    xAxis: getXAxisConfig(chartData, axisConfig, 'bar'),
    yAxis: { type: 'value', show: false },
    series: [
      {
        type: 'bar',
        data: chartData.y,
        itemStyle: { color: CHART_COLORS.primary, borderRadius: [5, 5, 0, 0] },
        barMaxWidth: 28,
      },
    ],
  } as EChartsOption;
};

const renderPreview = (preview: FeedAssetPreview, compact: boolean) => {
  const series = buildSeries(preview.data);
  const chartClass = compact ? 'feed-card-chart feed-card-chart--mini' : 'feed-card-chart';
  const showTooltip = !compact;
  const showAxes = !compact;
  if (series.length === 0) {
    return (
      <div className={`${chartClass} flex items-center justify-center text-xs text-[var(--ant-color-text-tertiary)]`}>
        <UiText s="No preview data yet" />
      </div>
    );
  }

  if (preview.type === 'dashboard') {
    const latest = series[series.length - 1]?.value ?? 0;
    const first = series[0]?.value ?? latest;
    const change = latest - first;
    const changeLabel = `${change >= 0 ? '+' : ''}${change}`;

    if (compact) {
      return (
        <div className="w-full h-8 overflow-hidden rounded-md bg-[var(--ant-color-bg-container)]">
          <MiniEChart option={buildAreaOption(series, { showAxes: false, showTooltip: false })} />
        </div>
      );
    }

    return (
      <div className="w-full min-h-[140px] h-[180px] flex flex-col p-4 bg-[var(--ant-color-bg-container)] relative overflow-hidden">
        <div className="flex justify-between items-start mb-2 z-10 w-full">
          <div>
            <div className="text-xs font-semibold text-[var(--ant-color-text-secondary)] tracking-wider mb-1">
              <UiText s="Weekly Performance" />
            </div>
            <div className="text-2xl font-bold text-[var(--ant-color-text)] leading-tight">{latest}</div>
          </div>
          <div
            className={
              change >= 0
                ? 'inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-[var(--ant-color-success-bg)] text-[var(--ant-color-success)]'
                : 'inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-[var(--ant-color-bg-layout)] text-[var(--ant-color-text-secondary)]'
            }
          >
            {changeLabel}
          </div>
        </div>

        <div className="flex-1 w-full min-h-0 absolute bottom-0 left-0 right-0 h-2/3">
          <MiniEChart option={buildAreaOption(series, { showAxes: true, showTooltip })} />
        </div>
      </div>
    );
  }

  if (preview.type === 'pie') {
    return (
      <div className={chartClass}>
        <MiniEChart option={buildPieOption(series, compact, showTooltip)} />
      </div>
    );
  }

  if (preview.type === 'line') {
    return (
      <div className={chartClass}>
        <MiniEChart option={buildLineOption(series, { showAxes, showTooltip, compact })} />
      </div>
    );
  }

  return (
    <div className={chartClass}>
      <MiniEChart option={buildBarOption(series, { showAxes, showTooltip })} />
    </div>
  );
};

/**
 * ChartLivePreview — renders a single `chart` type feed item using live data.
 * Falls back to FeedPreviewEmpty if the live data cannot be fetched.
 */
const ChartLivePreview: React.FC<{ item: FeedItem }> = ({ item }) => {
  const uiText = useUiText();
  const [widget, setWidget] = useState<WidgetInstance | null>(null);
  const [loading, setLoading] = useState(true);
  // Distinct from "no widget yet" (still loading, or nothing configured to preview) —
  // this fetch genuinely failed, so unlike the general empty state, Retry makes sense.
  const [fetchFailed, setFetchFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  // The chart's own dashboard palette (live post), never the one open in the studio.
  const [dashboardPalette, setDashboardPalette] = useState<string | undefined>(undefined);

  useEffect(() => {
    const dashboardId = item.asset.dashboardId;
    const chartId = item.assetId;
    if (!dashboardId || !chartId) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setFetchFailed(false);
    Promise.all([
      chartService.getChart(dashboardId, chartId),
      chartService.executeChart(dashboardId, chartId).catch(() => null),
      chartService.getDashboard(dashboardId).catch(() => null),
    ])
      .then(([chart, execution, dashboard]) => {
        if (cancelled) return;
        const chartOptions = { ...(chart.chartOptions || {}) };
        const palette = (dashboard?.config as Record<string, unknown> | undefined)?.default_color_palette;
        setDashboardPalette(typeof palette === 'string' ? palette : undefined);
        setWidget({
          id: `feed-chart-${item.id}`,
          title: feedItemDisplayTitle({ title: chart.title || item.title, asset: item.asset }) || '',
          chartType: chart.chartType as WidgetInstance['chartType'],
          chartData: execution?.data ?? undefined,
          chartOptions,
          chartQuery: chart.chartQuery,
          dataSourceId: chart.dataSourceId ?? null,
          isLoading: false,
          error: null,
        } as WidgetInstance);
      })
      .catch(() => {
        if (cancelled) return;
        setWidget(null);
        setFetchFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item.assetId, item.asset.dashboardId, item.id, item.title, retryNonce]);

  if (loading) {
    return (
      <div className="w-full h-full min-h-[180px] flex items-center justify-center">
        <div className="w-full h-[180px] bg-[var(--ant-color-border-secondary)] animate-pulse rounded-lg" />
      </div>
    );
  }

  if (!widget) {
    return fetchFailed ? (
      <FeedPreviewEmpty
        label={uiText("Couldn't load this chart")}
        hint={uiText("Check your connection and try again.")}
        onRetry={() => setRetryNonce((n) => n + 1)}
      />
    ) : (
      <FeedPreviewEmpty label={feedItemDisplayTitle(item) || item.asset.previewLabel || 'Chart'} />
    );
  }

  return (
    <div className="w-full h-full min-h-[200px]">
      <DashboardPaletteProvider palette={dashboardPalette}>
        <WidgetPreview widget={widget} readOnly minHeight={INSIGHT_CHART_MIN_HEIGHT} />
      </DashboardPaletteProvider>
    </div>
  );
};

const InsightChartPreview: React.FC<{ item: FeedItem }> = ({ item }) => {
  const widget = useMemo((): WidgetInstance | null => {
    const chartWidget = item.asset.chartWidget;
    if (!chartWidget?.chartType) return null;
    return {
      id: `feed-insight-${item.id}`,
      title: feedItemDisplayTitle(item) || '',
      chartType: chartWidget.chartType as WidgetInstance['chartType'],
      chartData: chartWidget.chartData as WidgetInstance['chartData'],
      chartOptions: chartWidget.chartOptions,
      chartQuery: chartWidget.chartQuery,
    };
  }, [item]);

  if (widget) {
    return (
      <div className="w-full h-full min-h-[200px]">
        <WidgetPreview widget={widget} readOnly minHeight={INSIGHT_CHART_MIN_HEIGHT} />
      </div>
    );
  }

  return null;
};

const DashboardSnapshotPreview: React.FC<Pick<FeedPreviewVisualProps, 'item' | 'maxPreviews'>> = ({
  item,
  maxPreviews,
}) => {
  const previewLimit =
    typeof maxPreviews === 'number' ? Math.min(maxPreviews, DASHBOARD_PREVIEW_LIMIT) : DASHBOARD_PREVIEW_LIMIT;

  return (
    <div className="feed-dashboard-card-preview">
      <FeedPostViewer item={item} variant="card" maxWidgets={previewLimit} />
    </div>
  );
};

const FeedPreviewVisual: React.FC<FeedPreviewVisualProps> = ({ item, maxPreviews, showOverflowBadge = false }) => {
  const previews = useMemo(() => normalizePreviews(item), [item]);

  if (item.assetType === 'dashboard') {
    if (item.renderMode === 'snapshot') {
      return <DashboardSnapshotPreview item={item} maxPreviews={maxPreviews} />;
    }

    // Legacy live posts do not carry captured chart data, so fetch a bounded preview.
    if (item.asset.dashboardId) {
      return <FeedDashboardChartGrid item={item} maxWidgets={typeof maxPreviews === 'number' ? maxPreviews : 4} />;
    }
    return <DashboardSnapshotPreview item={item} maxPreviews={maxPreviews} />;
  }

  // `chart` type — render live interactive chart via ECharts
  if (item.assetType === 'chart') {
    // If backend pre-serialised the chart widget, render it directly
    const hasChartWidget = Boolean(item.asset.chartWidget?.chartType);
    if (hasChartWidget) {
      return <InsightChartPreview item={item} />;
    }
    // Otherwise fetch live data (needs dashboardId in asset)
    if (item.asset.dashboardId || item.assetId) {
      return <ChartLivePreview item={item} />;
    }
    // Final fallback: sparkline
    if (previews.length > 0 && previews[0]?.data && previews[0].data.length > 0) {
      return (
        <div className="w-full h-full flex items-center justify-center p-4">
          {renderPreview(previews[0], false)}
        </div>
      );
    }
    return (
      <div className="w-full h-full flex items-center justify-center p-8 text-sm text-[var(--ant-color-text-description)]">
        {feedItemDisplayTitle(item) || 'Chart'}
      </div>
    );
  }

  if (item.assetType === 'insight') {
    const hasChartWidget = Boolean(item.asset.chartWidget?.chartType);
    if (hasChartWidget) {
      return <InsightChartPreview item={item} />;
    }
    if (previews.length > 0 && previews[0]?.data && previews[0].data.length > 0) {
      return (
        <div className="w-full h-full flex items-center justify-center p-4">
          {renderPreview(previews[0], false)}
        </div>
      );
    }
    return (
      <div className="w-full h-full flex items-center justify-center p-8 text-sm text-[var(--ant-color-text-description)]">
        {feedItemDisplayTitle(item) || 'Insight'}
      </div>
    );
  }

  if (previews.length > 1) {
    const cappedPreviews = typeof maxPreviews === 'number' ? previews.slice(0, maxPreviews) : previews;
    const overflow = Math.max(0, previews.length - cappedPreviews.length);
    const overflowLabel = `${cappedPreviews.length}+`;
    const gridCount = Math.min(cappedPreviews.length, 4);

    // Determine grid layout based on count
    let gridLayoutUrl = 'grid-cols-1';
    if (gridCount === 2) gridLayoutUrl = 'grid-cols-2';
    else if (gridCount > 2) gridLayoutUrl = 'grid-cols-2 grid-rows-2';

    return (
      <div className={`grid gap-2 w-full ${gridLayoutUrl}`}>
        {cappedPreviews.map((preview, index) => (
          <div
            key={`${preview.type}-${index}`}
            className="relative bg-[var(--ant-color-bg-container)] overflow-hidden flex items-center justify-center min-h-[160px]"
          >
            {renderPreview(preview, true)}
            {showOverflowBadge && overflow > 0 && index === cappedPreviews.length - 1 && (
              <div className="absolute inset-0 flex items-center justify-center bg-gray-900/60 text-white font-bold text-xl backdrop-blur-sm">
                {overflowLabel}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="w-full h-full flex items-center justify-center p-4">
      {renderPreview(previews[0], false)}
    </div>
  );
};

export default FeedPreviewVisual;
