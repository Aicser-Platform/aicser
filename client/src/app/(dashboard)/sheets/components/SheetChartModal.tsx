'use client';

import React, { useMemo, useState } from 'react';
import { BarChart3, Pin, SlidersHorizontal } from 'lucide-react';
import type { Model } from '@ironcalc/workbook';
import type { DataRange } from '@/services/workbookService';
import { extractSheetTableDatasets } from './sheetTableExtract';
import { SharedChartRenderer } from '@/components/charts/SharedChartRenderer';
import { AddChartToDashboardModal } from '@/components/charts/AddChartToDashboardModal';
import { useAddChartToDashboard } from '@/hooks/useAddChartToDashboard';
import { buildChatMessagePinSource } from '@/components/charts/buildChatChartPinPayload';
import { useOpenChartDesignerFromChat } from '@/hooks/useOpenChartDesignerFromChat';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export interface SheetChartModalProps {
  open: boolean;
  onClose: () => void;
  model: Model | null;
  ranges: DataRange[];
  sheetName: (sheet: number) => string;
  workbookId: string;
  workbookTitle: string;
}

const CHART_TYPES = [
  { label: 'Bar Chart', value: 'bar' },
  { label: 'Line Chart', value: 'line' },
  { label: 'Area Chart', value: 'area' },
  { label: 'Pie Chart', value: 'pie' },
  { label: 'Scatter Plot', value: 'scatter' },
];

export function SheetChartModal({
  open,
  onClose,
  model,
  ranges,
  sheetName,
  workbookId,
  workbookTitle,
}: SheetChartModalProps) {
  const uiText = useUiText();
  const datasets = useMemo(() => {
    return extractSheetTableDatasets(model, ranges, sheetName).map((d) => ({
      id: d.id,
      name: d.name,
      columns: d.columns,
      rows: d.rows.map((row) => {
        const item: Record<string, unknown> = {};
        d.columns.forEach((col, i) => { item[col] = row[i]; });
        return item;
      }),
    }));
  }, [model, ranges, sheetName]);

  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const activeDataset = useMemo(() => {
    return datasets.find((d) => d.id === selectedDatasetId) || datasets[0] || null;
  }, [datasets, selectedDatasetId]);

  const [chartType, setChartType] = useState<string>('bar');
  const [xAxisField, setXAxisField] = useState<string>('');
  const [yAxisField, setYAxisField] = useState<string>('');

  React.useEffect(() => {
    if (activeDataset && activeDataset.columns.length > 0) {
      if (!xAxisField || !activeDataset.columns.includes(xAxisField)) {
        setXAxisField(activeDataset.columns[0]);
      }
      if (!yAxisField || !activeDataset.columns.includes(yAxisField)) {
        const numCol = activeDataset.columns.find((c) =>
          activeDataset.rows.some((r) => typeof r[c] === 'number')
        );
        setYAxisField(numCol || activeDataset.columns[1] || activeDataset.columns[0]);
      }
    }
  }, [activeDataset, xAxisField, yAxisField]);

  const chartData = useMemo(() => {
    if (!activeDataset || !xAxisField || !yAxisField) return null;

    const categories = activeDataset.rows.map((r) => String(r[xAxisField] ?? ''));
    const values = activeDataset.rows.map((r) => {
      const v = r[yAxisField];
      return typeof v === 'number' ? v : Number(v) || 0;
    });

    return {
      x: categories,
      y: values,
      series: [
        {
          name: yAxisField,
          data: values,
          type: chartType === 'area' ? 'line' : chartType,
          areaStyle: chartType === 'area' ? {} : undefined,
        },
      ],
    };
  }, [activeDataset, xAxisField, yAxisField, chartType]);

  const addToDashboard = useAddChartToDashboard();
  const { openInDesigner, opening: openingDesigner } = useOpenChartDesignerFromChat();

  const handlePin = async () => {
    if (!chartData) return;
    const pinSource = buildChatMessagePinSource({
      id: `sheet-${workbookId}-${Date.now()}`,
      echartsConfig: {
        title: { text: `${yAxisField} by ${xAxisField}` },
        series: chartData.series,
        xAxis: { type: 'category', data: chartData.x },
        yAxis: { type: 'value' },
      },
      title: `${yAxisField} by ${xAxisField} (${workbookTitle})`,
      queryResult: activeDataset?.rows,
    });
    await addToDashboard.openModal(pinSource, null);
  };

  const handleOpenDesigner = async () => {
    if (!chartData) return;
    const pinSource = buildChatMessagePinSource({
      id: `sheet-${workbookId}-${Date.now()}`,
      echartsConfig: {
        title: { text: `${yAxisField} by ${xAxisField}` },
        series: chartData.series,
        xAxis: { type: 'category', data: chartData.x },
        yAxis: { type: 'value' },
      },
      title: `${yAxisField} by ${xAxisField} (${workbookTitle})`,
      queryResult: activeDataset?.rows,
    });
    await openInDesigner({
      source: pinSource,
      title: `${yAxisField} by ${xAxisField} (${workbookTitle})`,
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
        <DialogContent className="sm:max-w-[820px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BarChart3 className="size-4" />
              <span><UiText s="Sheet Visualizer & Charting" /></span>
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground"><UiText s="Data Source Range" /></span>
                <NativeSelect className="w-full" value={activeDataset?.id ?? ''} onChange={(e) => setSelectedDatasetId(e.target.value)} aria-label={uiText("Data Source Range")}>
                  {!datasets.length ? <NativeSelectOption value=""><UiText s="Select dataset" /></NativeSelectOption> : null}
                  {datasets.map((d) => <NativeSelectOption key={d.id} value={d.id}>{d.name}</NativeSelectOption>)}
                </NativeSelect>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground"><UiText s="Chart Type" /></span>
                <NativeSelect className="w-full" value={chartType} onChange={(e) => setChartType(e.target.value)} aria-label={uiText("Chart Type")}>
                  {CHART_TYPES.map((opt) => <NativeSelectOption key={opt.value} value={opt.value}>{opt.label}</NativeSelectOption>)}
                </NativeSelect>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground"><UiText s="X Axis (Category)" /></span>
                <NativeSelect className="w-full" value={xAxisField} onChange={(e) => setXAxisField(e.target.value)} aria-label={uiText("X Axis (Category)")}>
                  {(activeDataset?.columns ?? []).map((c) => <NativeSelectOption key={c} value={c}>{c}</NativeSelectOption>)}
                </NativeSelect>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground"><UiText s="Y Axis (Metric)" /></span>
                <NativeSelect className="w-full" value={yAxisField} onChange={(e) => setYAxisField(e.target.value)} aria-label={uiText("Y Axis (Metric)")}>
                  {(activeDataset?.columns ?? []).map((c) => <NativeSelectOption key={c} value={c}>{c}</NativeSelectOption>)}
                </NativeSelect>
              </label>
            </div>

            {chartData ? (
              <div className="h-[350px] rounded-lg border p-3">
                <SharedChartRenderer
                  chartType={chartType}
                  chartData={chartData}
                  chartOptions={{ title: `${yAxisField} by ${xAxisField}` }}
                  minHeight={350}
                />
              </div>
            ) : (
              <div className="px-6 py-12 text-center text-muted-foreground">
                <UiText s="Select columns above to render a chart from this sheet." />
              </div>
            )}
          </div>
          <DialogFooter className="sm:justify-between">
            <Button variant="outline" onClick={() => void handleOpenDesigner()} disabled={openingDesigner || !chartData}>
              {openingDesigner ? <Spinner /> : <SlidersHorizontal />}
              <UiText s="Open in Chart Designer" />
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onClose}><UiText s="Close" /></Button>
              <Button onClick={() => void handlePin()} disabled={!chartData}>
                <Pin />
                <UiText s="Pin to Dashboard" />
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
        subtitle={`From Sheet: ${workbookTitle}`}
      />
    </>
  );
}
