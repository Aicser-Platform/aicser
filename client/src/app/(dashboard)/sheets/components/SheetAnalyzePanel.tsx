'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Copy, Pin, Plus, RefreshCw, SlidersHorizontal, Table2, X } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import type { Model } from '@ironcalc/workbook';
import { useTranslations } from 'next-intl';
import type { DataRange } from '@/services/workbookService';
import { pivot } from '@/app/(dashboard)/notebooks/components/chartShape';
import { shapeChart } from '@/app/(dashboard)/notebooks/components/chartShape';
import { suggestChart, suggestPivot } from '@/app/(dashboard)/notebooks/components/chartDefaults';
import { PivotView, pivotGrid } from '@/app/(dashboard)/notebooks/components/PivotView';
import { PivotFieldsPanel, emptyPivotLayout } from '@/components/analytics/PivotFieldsPanel';
import { ChartFieldsPanel } from '@/components/analytics/ChartFieldsPanel';
import { layoutToPivotSpec } from '@/components/analytics/pivotFieldLayout';
import {
  emptyChartLayout,
  type ChartFieldLayout,
  type PivotFieldLayout,
} from '@/components/analytics/pivotFieldLayout';
import { SharedChartRenderer } from '@/components/charts/SharedChartRenderer';
import { AddChartToDashboardModal } from '@/components/charts/AddChartToDashboardModal';
import { useAddChartToDashboard } from '@/hooks/useAddChartToDashboard';
import { buildChatMessagePinSource } from '@/components/charts/buildChatChartPinPayload';
import { useOpenChartDesignerFromChat } from '@/hooks/useOpenChartDesignerFromChat';
import { writeTable } from './cellEncoding';
import { extractSheetTableDatasets, type SheetGridSelection } from './sheetTableExtract';
import { friendlyError } from '@/utils/friendlyError';
import {
  type SheetInsertPlacement,
  resolveSheetWriteAnchor,
  shapedChartToGrid,
} from './sheetInsertAnchor';

export type AnalyzeTab = 'pivot' | 'chart';

/** Restores Analyze panel field layout when reopening a linked chart on the sheet. */
export type SheetAnalyzeRestore = {
  tab?: AnalyzeTab;
  datasetId?: string;
  pivotLayout?: PivotFieldLayout;
  chartLayout?: ChartFieldLayout;
  chartType?: 'bar' | 'line' | 'area' | 'pie' | 'scatter';
};

export function SheetAnalyzePanel({
  tab,
  onTabChange,
  onClose,
  model,
  ranges,
  sheetName,
  gridSelection,
  readOnly,
  workbookId,
  workbookTitle,
  restore,
  restoreKey,
  onTableInserted,
  onRefreshRange,
  onInsertVisualChart,
  onPivotInserted,
}: {
  tab: AnalyzeTab;
  onTabChange: (t: AnalyzeTab) => void;
  onClose: () => void;
  model: Model | null;
  ranges: DataRange[];
  sheetName: (sheet: number) => string;
  gridSelection?: SheetGridSelection | null;
  readOnly?: boolean;
  workbookId: string;
  workbookTitle: string;
  restore?: SheetAnalyzeRestore | null;
  restoreKey?: string | null;
  onTableInserted?: (written: { sheet: number; row: number; column: number; width: number; height: number }) => void;
  /** Re-run a live data range query into the grid (then pivot/chart re-read cells). */
  onRefreshRange?: (range: DataRange) => Promise<void>;
  onInsertVisualChart?: (payload: {
    chartType: string;
    chartData: { x: string[]; series: { name: string; data: (number | null)[]; type?: string; areaStyle?: object }[] };
    title: string;
    placement: SheetInsertPlacement;
    analyzeBinding?: SheetAnalyzeRestore;
  }) => void;
  onPivotInserted?: (payload: {
    sheet: number;
    row: number;
    column: number;
    width: number;
    height: number;
    analyzeBinding: SheetAnalyzeRestore;
  }) => void;
}) {
  const t = useTranslations('sheets');
  const datasets = useMemo(
    () => extractSheetTableDatasets(model, ranges, sheetName, gridSelection),
    [model, ranges, sheetName, gridSelection],
  );

  const [datasetId, setDatasetId] = useState('selection');
  const [pickOtherTable, setPickOtherTable] = useState(false);
  const [pivotLayout, setPivotLayout] = useState(emptyPivotLayout);
  const [chartLayout, setChartLayout] = useState<ChartFieldLayout>(emptyChartLayout);
  const [chartType, setChartType] = useState<'bar' | 'line' | 'area' | 'pie' | 'scatter'>('bar');
  const [insertPlacement, setInsertPlacement] = useState<SheetInsertPlacement>('active_cell');
  const [refreshing, setRefreshing] = useState(false);
  const [boundColumnsKey, setBoundColumnsKey] = useState('');

  const active = useMemo(
    () => datasets.find((d) => d.id === datasetId) || datasets[0] || null,
    [datasets, datasetId],
  );

  const columnsKey = (cols: string[]) => cols.join('\0');

  const applyFieldSuggestions = useCallback((ds: NonNullable<typeof active>) => {
    const s = suggestPivot(ds.columns, ds.rows);
    setPivotLayout({
      ...emptyPivotLayout,
      rows: s.rows ?? [],
      columns: s.columns ?? [],
      values: s.values?.length ? s.values : [],
      agg: (s.agg && s.agg !== 'none' ? s.agg : 'sum') as typeof emptyPivotLayout.agg,
    });
    const chart = suggestChart(ds.columns, ds.rows);
    const chartTypeFromSuggest = chart.type === 'scatter' ? 'scatter' : chart.type === 'line' ? 'line' : 'bar';
    setChartType(chartTypeFromSuggest);
    setChartLayout({
      ...emptyChartLayout,
      category: chart.x ?? null,
      values: chart.y ?? [],
      agg: (chart.agg && chart.agg !== 'none' ? chart.agg : 'sum') as typeof emptyChartLayout.agg,
    });
    setBoundColumnsKey(columnsKey(ds.columns));
  }, []);

  useEffect(() => {
    const hasSelection = datasets.some((d) => d.id === 'selection');
    setDatasetId(hasSelection ? 'selection' : (datasets[0]?.id ?? ''));
    setPickOtherTable(false);
  }, [datasets, gridSelection?.label]);

  useEffect(() => {
    if (!restore || !restoreKey) return;
    if (restore.tab) onTabChange(restore.tab);
    if (restore.datasetId) setDatasetId(restore.datasetId);
    if (restore.pivotLayout) setPivotLayout(restore.pivotLayout);
    if (restore.chartLayout) setChartLayout(restore.chartLayout);
    if (restore.chartType) setChartType(restore.chartType);
    if (restore.datasetId || restore.pivotLayout || restore.chartLayout) {
      setPickOtherTable(Boolean(restore.datasetId && restore.datasetId !== 'selection'));
    }
  }, [restore, restoreKey, onTabChange]);

  useEffect(() => {
    if (!active) {
      setPivotLayout(emptyPivotLayout);
      setBoundColumnsKey('');
      return;
    }
    applyFieldSuggestions(active);
  }, [active?.id, applyFieldSuggestions]);

  const columnsDrifted = Boolean(
    active && boundColumnsKey && columnsKey(active.columns) !== boundColumnsKey,
  );

  const boundRange = useMemo(
    () => (active?.rangeId ? ranges.find((r) => r.id === active.rangeId) : undefined),
    [active?.rangeId, ranges],
  );

  const bindingDescription = useMemo(() => {
    if (!active) return null;
    if (active.sourceKind === 'selection') return t('analyze_binding_selection');
    if (active.sourceKind === 'range') return t('analyze_binding_range', { name: active.name });
    return t('analyze_binding_sheet');
  }, [active, t]);

  const handleRefreshBinding = async () => {
    if (!active?.live || !boundRange || !onRefreshRange) return;
    setRefreshing(true);
    try {
      await onRefreshRange(boundRange);
      message.success(t('refresh_all'));
    } catch (err) {
      message.error(friendlyError(err, t('analyze_refresh_failed')));
    } finally {
      setRefreshing(false);
    }
  };

  const pivotLabels = useMemo(() => ({
    fieldsTitle: t('pivot_fields_title'),
    fieldsHint: t('pivot_fields_dnd_hint'),
    zoneRows: t('pivot_rows'),
    zoneColumns: t('pivot_columns'),
    zoneValues: t('pivot_values'),
    zoneFilters: t('pivot_filters'),
    summarize: t('pivot_summarize'),
    addToRow: t('pivot_add_row'),
    addToColumn: t('pivot_add_column'),
    addToValues: t('pivot_add_values'),
    addToFilters: t('pivot_add_filters'),
    aggLabel: (agg: string) => t(`pivot_agg_${agg}`),
    filterAll: t('pivot_filter_all'),
    dragHint: t('pivot_drop_hint'),
  }), [t]);

  const chartLabels = useMemo(() => ({
    fieldsTitle: t('chart_fields_title'),
    fieldsHint: t('pivot_fields_dnd_hint'),
    zoneCategory: t('chart_x'),
    zoneSeries: t('chart_split_by'),
    zoneValues: t('chart_y'),
    summarize: t('pivot_summarize'),
    dragHint: t('pivot_drop_hint'),
    aggLabel: (agg: string) => t(`pivot_agg_${agg}`),
  }), [t]);

  const pivotSpec = useMemo(() => (active ? layoutToPivotSpec(pivotLayout) : null), [active, pivotLayout]);
  const pivotResult = useMemo(() => {
    if (!active || !pivotSpec || !pivotLayout.rows.length) return null;
    return pivot(active.columns, active.rows, pivotSpec);
  }, [active, pivotSpec, pivotLayout.rows.length]);

  const shaped = useMemo(() => {
    if (!active || !chartLayout.category) return null;
    const y = chartLayout.values.length ? chartLayout.values : [];
    const agg = y.length ? chartLayout.agg : 'count';
    return shapeChart(active.columns, active.rows, {
      x: chartLayout.category,
      y,
      agg,
      series: chartType === 'pie' ? null : chartLayout.series,
    });
  }, [active, chartLayout, chartType]);

  const chartRenderData = useMemo(() => {
    if (!shaped) return null;
    return {
      x: shaped.categories,
      y: shaped.series[0]?.data ?? [],
      series: shaped.series.map((s) => ({
        name: s.name,
        data: s.data,
        type: chartType === 'area' ? 'line' : chartType,
        areaStyle: chartType === 'area' ? {} : undefined,
      })),
    };
  }, [shaped, chartType]);

  const addToDashboard = useAddChartToDashboard();
  const { openInDesigner, opening: openingDesigner } = useOpenChartDesignerFromChat();

  const buildPinSource = () => {
    if (!chartRenderData || !chartLayout.category || !active) return null;
    const title = `${chartLayout.values.join(', ') || 'count'} by ${chartLayout.category}`;
    const rows = active.rows.map((row) => {
      const item: Record<string, unknown> = {};
      active.columns.forEach((col, i) => { item[col] = row[i]; });
      return item;
    });
    return buildChatMessagePinSource({
      id: `sheet-${workbookId}-${crypto.randomUUID()}`,
      echartsConfig: {
        title: { text: title },
        series: chartRenderData.series,
        xAxis: { type: 'category', data: chartRenderData.x },
        yAxis: { type: 'value' },
      },
      title: `${title} (${workbookTitle})`,
      queryResult: rows,
    });
  };

  const handleCopyPivot = () => {
    if (!pivotResult) return;
    const grid = pivotGrid(pivotResult, t('pivot_grand_total'));
    const tsv = [grid.columns.join('\t'), ...grid.rows.map((r) => r.join('\t'))].join('\n');
    void navigator.clipboard.writeText(tsv);
    message.success(t('pivot_copied'));
  };

  const insertPlacementOptions = useMemo(() => ([
    { value: 'active_cell' as const, label: t('insert_at_active_cell') },
    { value: 'below_selection' as const, label: t('insert_below_selection'), disabled: !gridSelection },
    { value: 'new_sheet' as const, label: t('insert_new_sheet') },
  ]), [t, gridSelection]);

  const writeAtPlacement = (
    columns: string[],
    rows: unknown[][],
    newSheetName: string,
  ) => {
    if (!model) return null;
    const { sheet, row, column } = resolveSheetWriteAnchor(model, insertPlacement, gridSelection, newSheetName);
    const written = writeTable(model, sheet, row, column, columns, rows);
    onTableInserted?.({ sheet, row, column, width: written.width, height: written.height });
    return written;
  };

  const handleInsertPivot = () => {
    if (!model || !pivotResult) return;
    try {
      const grid = pivotGrid(pivotResult, t('pivot_grand_total'));
      const { sheet, row, column } = resolveSheetWriteAnchor(
        model,
        insertPlacement,
        gridSelection,
        t('pivot_table'),
      );
      const written = writeTable(model, sheet, row, column, grid.columns, grid.rows);
      onTableInserted?.({
        sheet,
        row,
        column,
        width: written.width,
        height: written.height,
      });
      onPivotInserted?.({
        sheet,
        row,
        column,
        width: written.width,
        height: written.height,
        analyzeBinding: {
          tab: 'pivot',
          datasetId,
          pivotLayout,
        },
      });
      message.success(t('pivot_inserted'));
    } catch (err) {
      message.error(friendlyError(err, t('pivot_insert_failed')));
    }
  };

  const handleCopyChart = () => {
    if (!shaped || !chartLayout.category) return;
    const { columns, rows } = shapedChartToGrid(shaped, chartLayout.category);
    const tsv = [columns.join('\t'), ...rows.map((r) => r.join('\t'))].join('\n');
    void navigator.clipboard.writeText(tsv);
    message.success(t('chart_copied'));
  };

  const handleInsertVisualChart = () => {
    if (!chartRenderData || !chartLayout.category || !onInsertVisualChart) return;
    const title = `${chartLayout.values.join(', ') || t('pivot_agg_count')} · ${chartLayout.category}`;
    onInsertVisualChart({
      chartType,
      chartData: chartRenderData,
      title,
      placement: insertPlacement,
      analyzeBinding: {
        tab: 'chart',
        datasetId,
        chartLayout,
        chartType,
      },
    });
    message.success(t('chart_inserted_visual'));
  };

  const handleInsertChart = () => {
    if (!model || !shaped || !chartLayout.category) return;
    try {
      const title = `${chartLayout.values.join(', ') || t('pivot_agg_count')} · ${chartLayout.category}`;
      const { columns, rows } = shapedChartToGrid(shaped, chartLayout.category);
      const { sheet, row, column } = resolveSheetWriteAnchor(model, insertPlacement, gridSelection, t('chart'));
      model.pauseEvaluation();
      try {
        model.setUserInput(sheet, row, column, `'${title}`);
        model.updateRangeStyle({ sheet, row, column, width: 1, height: 1 }, 'font.b', 'true');
      } finally {
        model.resumeEvaluation();
      }
      const written = writeTable(model, sheet, row + 2, column, columns, rows);
      onTableInserted?.({
        sheet,
        row,
        column,
        width: Math.max(written.width, 1),
        height: written.height + 2,
      });
      message.success(t('chart_inserted'));
    } catch (err) {
      message.error(friendlyError(err, t('chart_insert_failed')));
    }
  };

  const chartSpecForView = pivotSpec ? { ...pivotSpec, from: active?.name } : {};

  return (
    <AicserUi>
    <aside className="wb-panel wb-panel--analyze" aria-label={t('analyze_panel_title')}>
      <div className="wb-panel__head">
        <Segmented
          size="sm"
          label={t('analyze_panel_title')}
          value={tab}
          onChange={onTabChange}
          options={[
            { value: 'pivot', label: <span className="inline-flex items-center gap-1"><Table2 className="size-3.5" />{t('pivot_table')}</span> },
            { value: 'chart', label: <span className="inline-flex items-center gap-1"><BarChart3 className="size-3.5" />{t('chart')}</span> },
          ]}
        />
        <Button size="icon-sm" variant="ghost" aria-label={t('close')} onClick={onClose}><X /></Button>
      </div>

      {!datasets.length ? (
        <span className="text-sm text-muted-foreground">{t('pivot_no_data')}</span>
      ) : (
        <>
          <div className="wb-analyze__binding">
            <strong className="text-[13px]">{t('analyze_binding_title')}</strong>
            {bindingDescription ? (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-xs text-muted-foreground">{bindingDescription}</span>
                {active?.live ? <Badge>{t('analyze_binding_live')}</Badge> : null}
              </div>
            ) : null}
            {active ? (
              <span className="text-xs text-muted-foreground">
                {t('analyze_binding_rows', { columns: active.columns.length, rows: active.rows.length })}
              </span>
            ) : null}
            {columnsDrifted ? (
              <Alert
                variant="warning"
                title={t('analyze_columns_changed')}
                action={(
                  <Button size="sm" variant="outline" onClick={() => active && applyFieldSuggestions(active)}>
                    {t('analyze_reset_fields')}
                  </Button>
                )}
              />
            ) : null}
            <div className="flex flex-wrap gap-1">
              {active?.live && boundRange && onRefreshRange && !readOnly ? (
                <Button size="sm" variant="outline" disabled={refreshing} onClick={() => void handleRefreshBinding()}>
                  {refreshing ? <Spinner /> : <RefreshCw />}
                  {t('analyze_refresh_data')}
                </Button>
              ) : null}
              {datasets.some((d) => d.id === 'selection') && datasetId !== 'selection' ? (
                <Button size="sm" variant="link" onClick={() => { setDatasetId('selection'); setPickOtherTable(false); }}>
                  {t('analyze_use_selection')}
                </Button>
              ) : null}
              {active ? (
                <Button size="sm" variant="link" onClick={() => applyFieldSuggestions(active)}>
                  {t('analyze_reset_fields')}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="wb-analyze__source">
            <span className="mb-1 block text-xs text-muted-foreground">{t('pivot_step_table')}</span>
            {gridSelection && active?.id === 'selection' && !pickOtherTable ? (
              <div className="flex flex-col gap-1">
                <span className="text-[13px]">{t('pivot_using_selection', { area: gridSelection.label })}</span>
                {datasets.length > 1 ? (
                  <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setPickOtherTable(true)}>
                    {t('pivot_pick_other_table')}
                  </Button>
                ) : null}
              </div>
            ) : (
              <NativeSelect size="sm" className="w-full" aria-label={t('pivot_step_table')} value={active?.id ?? ''} onChange={(e) => setDatasetId(e.target.value)}>
                {datasets.map((d) => (
                  <NativeSelectOption key={d.id} value={d.id}>
                    {d.id === 'selection'
                      ? t('pivot_dataset_selection', { area: d.name, rows: d.rows.length })
                      : `${d.name} (${d.rows.length.toLocaleString()} rows)`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </div>

          {tab === 'pivot' && active ? (
            <>
              <PivotFieldsPanel
                compact
                columns={active.columns}
                rows={active.rows}
                layout={pivotLayout}
                onChange={setPivotLayout}
                labels={pivotLabels}
                disabled={readOnly}
              />
              {pivotLayout.rows.length && pivotResult ? (
                <div className="wb-analyze__preview">
                  <PivotView spec={chartSpecForView} columns={active.columns} rows={active.rows} fileName={active.name} />
                </div>
              ) : (
                <span className="text-sm text-muted-foreground">{t('pivot_fields_empty')}</span>
              )}
              <div className="wb-analyze__insert">
                <span className="text-xs text-muted-foreground">{t('insert_placement_label')}</span>
                <NativeSelect size="sm" className="w-full" aria-label={t('insert_placement_label')} value={insertPlacement} disabled={readOnly} onChange={(e) => setInsertPlacement(e.target.value as SheetInsertPlacement)}>
                  {insertPlacementOptions.map((opt) => (
                    <NativeSelectOption key={opt.value} value={opt.value} disabled={opt.disabled}>{opt.label}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <div className="wb-analyze__actions">
                <Button size="sm" variant="outline" onClick={handleCopyPivot} disabled={!pivotResult}><Copy />{t('pivot_copy')}</Button>
                {!readOnly ? (
                  <Button size="sm" onClick={handleInsertPivot} disabled={!pivotResult}>
                    <Plus />
                    {t('pivot_insert')}
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}

          {tab === 'chart' && active ? (
            <>
              <NativeSelect size="sm" className="mb-2 w-full" aria-label={t('chart')} value={chartType} onChange={(e) => setChartType(e.target.value as typeof chartType)}>
                {(['bar', 'line', 'area', 'pie', 'scatter'] as const).map((k) => (
                  <NativeSelectOption key={k} value={k}>{t(`chart_type_${k}`)}</NativeSelectOption>
                ))}
              </NativeSelect>
              <ChartFieldsPanel
                columns={active.columns}
                layout={chartLayout}
                onChange={setChartLayout}
                labels={chartLabels}
                disabled={readOnly}
                hideSeries={chartType === 'pie'}
              />
              {chartRenderData ? (
                <div className="wb-analyze__chart">
                  <SharedChartRenderer
                    chartType={chartType}
                    chartData={chartRenderData}
                    chartOptions={{ title: chartLayout.category ?? '' }}
                    minHeight={220}
                  />
                </div>
              ) : (
                <span className="text-sm text-muted-foreground">{t('chart_pick_fields')}</span>
              )}
              <div className="wb-analyze__insert">
                <span className="text-xs text-muted-foreground">{t('insert_placement_label')}</span>
                <NativeSelect size="sm" className="w-full" aria-label={t('insert_placement_label')} value={insertPlacement} disabled={readOnly} onChange={(e) => setInsertPlacement(e.target.value as SheetInsertPlacement)}>
                  {insertPlacementOptions.map((opt) => (
                    <NativeSelectOption key={opt.value} value={opt.value} disabled={opt.disabled}>{opt.label}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <div className="wb-analyze__actions">
                <Button size="sm" variant="outline" onClick={handleCopyChart} disabled={!chartRenderData}>
                  <Copy />
                  {t('chart_copy')}
                </Button>
                {!readOnly ? (
                  <>
                    <Button size="sm" onClick={handleInsertChart} disabled={!chartRenderData}>
                      <Plus />
                      {t('chart_insert_table')}
                    </Button>
                    {onInsertVisualChart ? (
                      <Button size="sm" variant="outline" onClick={handleInsertVisualChart} disabled={!chartRenderData}>
                        <BarChart3 />
                        {t('chart_insert_visual')}
                      </Button>
                    ) : null}
                  </>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={openingDesigner || !chartRenderData}
                  onClick={() => {
                    const pinSource = buildPinSource();
                    if (pinSource) void openInDesigner({ source: pinSource, title: pinSource.title ?? workbookTitle });
                  }}
                >
                  {openingDesigner ? <Spinner /> : <SlidersHorizontal />}
                  {t('chart_designer')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!chartRenderData}
                  onClick={() => {
                    const pinSource = buildPinSource();
                    if (pinSource) void addToDashboard.openModal(pinSource, null);
                  }}
                >
                  <Pin />
                  {t('chart_pin')}
                </Button>
              </div>
            </>
          ) : null}
        </>
      )}

      <AddChartToDashboardModal
        open={addToDashboard.open}
        dashboards={addToDashboard.modalDashboards}
        targetDashboardId={addToDashboard.targetDashboardId}
        onTargetChange={addToDashboard.setTargetDashboardId}
        creatingNew={addToDashboard.creatingNew}
        newDashboardName={addToDashboard.newDashboardName}
        onNewDashboardNameChange={addToDashboard.setNewDashboardName}
        onConfirm={() => void addToDashboard.confirmAdd()}
        onCancel={addToDashboard.closeModal}
        confirmLoading={addToDashboard.submitting}
        subtitle={t('chart_pin_from_sheet', { title: workbookTitle })}
      />
    </aside>
    </AicserUi>
  );
}
