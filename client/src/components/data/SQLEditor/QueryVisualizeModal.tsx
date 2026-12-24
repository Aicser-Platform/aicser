'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Camera, ChevronDown, LayoutDashboard, LineChart, X, Zap } from 'lucide-react';
import { DashboardLibrarySelect } from '@/app/(dashboard)/dashboards/components/DashboardLibrarySelect';
import { CREATE_NEW_DASHBOARD_ID } from '@/hooks/useAddChartToDashboard';
import {
  type BindColumn,
  type BindDataMode,
  type BindTarget,
  buildChartDataFromRows,
  inferChartMapping,
} from '@/app/(dashboard)/dashboards/utils/queryBindBridge';
import { X_GRAIN_OPTIONS } from '@/app/(dashboard)/dashboards/Properties/PropertiesPanelConfig';
import { WidgetPreview } from '@/app/(dashboard)/dashboards/widgets/WidgetPreview';
import type { WidgetInstance } from '@/app/(dashboard)/dashboards/stores/dashboardStoreTypes';
import {
  chartTypeSelectOptions,
  listDashboardVisualizeChartTypes,
  SHARED_CHART_TYPE_ORDER,
} from '@/components/charts/chartTypeCatalog';
import { getWidgetPropertyProfile } from '@/app/(dashboard)/dashboards/Properties/widgetPropertyProfile';
import { CHART_TYPE_CONFIGS } from '@/app/(dashboard)/dashboards/Properties/PropertiesPanelConfig';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { RadioGroup, RadioGroupItem } from '@/components/aicser-ui/radio-group';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Separator } from '@/components/aicser-ui/separator';
import { Spinner } from '@/components/aicser-ui/spinner';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export type QueryVisualizeModalValues = {
  target: BindTarget;
  dashboardId?: string;
  chartType: string;
  dataMode: BindDataMode;
  title: string;
  xField?: string;
  yFields: string[];
  /** Optional legend / break-by dimension (single measure only) */
  groupField?: string;
  /** Date bucketing for X */
  xGrain?: string;
  /** Extra drill hierarchy dimensions */
  drillPath?: string[];
};

type Props = {
  open: boolean;
  onCancel: () => void;
  onConfirm: (values: QueryVisualizeModalValues) => void;
  confirming?: boolean;
  defaultTitle?: string;
  hasResultRows?: boolean;
  projectId?: string | number | null;
  /** Current query result rows for live preview */
  resultRows?: Array<Record<string, unknown>>;
  /** Discovered / inferred columns */
  columns?: BindColumn[];
};

type Option = { value: string; label: string };

const FALLBACK_CHART_TYPES = chartTypeSelectOptions(SHARED_CHART_TYPE_ORDER);

function ClearableCombobox({
  value,
  onChange,
  options,
  placeholder,
}: {
  value?: string;
  onChange: (value: string | undefined) => void;
  options: Option[];
  placeholder: string;
}) {
  return (
    <div className="flex items-center gap-1">
      <Combobox
        className="min-w-0 flex-1"
        value={value}
        placeholder={placeholder}
        options={options}
        onChange={(next) => onChange(next || undefined)}
      />
      {value ? (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={placeholder} onClick={() => onChange(undefined)}>
          <X />
        </Button>
      ) : null}
    </div>
  );
}

function MultiCombobox({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  options: Option[];
  placeholder: string;
}) {
  const [query, setQuery] = useState('');
  const filtered = options.filter((option) => option.label.toLowerCase().includes(query.toLowerCase()));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="w-full justify-between font-normal">
          <span className="truncate">{value.length ? value.join(', ') : placeholder}</span>
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)]" align="start">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder} />
        <div className="max-h-48 overflow-auto">
          {filtered.map((option) => (
            <label key={option.value} className="flex items-center gap-2 px-1 py-1">
              <Checkbox
                checked={value.includes(option.value)}
                onCheckedChange={(checked) => {
                  onChange(checked === true
                    ? [...value, option.value]
                    : value.filter((item) => item !== option.value));
                }}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
        {value.length > 0 && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>
            <X />
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Metabase / Power BI style: preview + map fields + pin to dashboard / designer.
 */
export function QueryVisualizeModal({
  open,
  onCancel,
  onConfirm,
  confirming,
  defaultTitle,
  hasResultRows,
  projectId: _projectId,
  resultRows = [],
  columns = [],
}: Props) {
  const uiText = useUiText();
  const [target, setTarget] = useState<BindTarget>('dashboard');
  const [dashboardId, setDashboardId] = useState<string | undefined>();
  const [chartType, setChartType] = useState('bar');
  const [dataMode, setDataMode] = useState<BindDataMode>('live');
  const [title, setTitle] = useState(defaultTitle || 'Query chart');
  const [xField, setXField] = useState<string | undefined>();
  const [yFields, setYFields] = useState<string[]>([]);
  const [groupField, setGroupField] = useState<string | undefined>();
  const [xGrain, setXGrain] = useState<string | undefined>();
  const [drillPath, setDrillPath] = useState<string[]>([]);

  const columnOptions = useMemo(
    () => columns.map((c) => ({ value: c.name, label: `${c.name}${c.type && c.type !== 'unknown' ? ` (${c.type})` : ''}` })),
    [columns],
  );

  const chartTypeOptions = useMemo(() => {
    const available = listDashboardVisualizeChartTypes(resultRows);
    return available.length ? chartTypeSelectOptions(available) : FALLBACK_CHART_TYPES;
  }, [resultRows]);

  const mappingFields = CHART_TYPE_CONFIGS[chartType]?.fields || [];
  const isMetricOnly =
    chartType === 'stat' ||
    chartType === 'gauge' ||
    getWidgetPropertyProfile(chartType).kind === 'kpi';
  const yMax =
    mappingFields.find((f) => f.key === 'yMetrics')?.maxCount ??
    (['funnel', 'treemap', 'waterfall', 'bullet', 'geo', 'heatmap'].includes(chartType) ? 1 : undefined);
  const singleY = isMetricOnly || yMax === 1;
  const showCategory = !isMetricOnly && chartType !== 'scatter';
  const showLegendBreak =
    !isMetricOnly &&
    chartType !== 'table' &&
    yFields.length <= 1 &&
    mappingFields.some((f) => f.key === 'groupField' || f.key === 'legend');
  const showDrill =
    !isMetricOnly && mappingFields.some((f) => f.key === 'drillPath' || f.key === 'xGrain');
  const showDateGrain = showCategory && Boolean(xField) && mappingFields.some((f) => f.key === 'xGrain');

  useEffect(() => {
    if (!chartTypeOptions.some((o) => o.value === chartType) && chartTypeOptions[0]) {
      setChartType(chartTypeOptions[0].value);
    }
  }, [chartTypeOptions, chartType]);

  useEffect(() => {
    if (singleY && yFields.length > 1) {
      setYFields(yFields.slice(0, 1));
    }
  }, [singleY, yFields]);

  // Reset mapping when modal opens / columns change
  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle || 'Query chart');
    setDataMode('live');
    const inferred = inferChartMapping(columns, chartType, {
      sampleRows: resultRows,
      preferNoneAggregation: true,
    });
    setXField(inferred.x);
    setYFields(inferred.yMetrics.map((m) => m.field).filter(Boolean));
    setGroupField(inferred.groupField);
    setXGrain(undefined);
    setDrillPath([]);
  }, [open, defaultTitle, columns]);

  useEffect(() => {
    if (!open) return;
    const inferred = inferChartMapping(columns, chartType, {
      sampleRows: resultRows,
      preferNoneAggregation: true,
    });
    setXField((prev) => (prev && columns.some((c) => c.name === prev) ? prev : inferred.x));
    setYFields((prev) => {
      const valid = prev.filter((f) => columns.some((c) => c.name === f));
      return valid.length ? valid : inferred.yMetrics.map((m) => m.field).filter(Boolean);
    });
    setGroupField((prev) => {
      if (prev && columns.some((c) => c.name === prev)) return prev;
      return inferred.groupField;
    });
  }, [chartType, columns, open]);

  // Multi-Y clears legend (XOR)
  useEffect(() => {
    if (yFields.length > 1 && groupField) setGroupField(undefined);
  }, [yFields, groupField]);

  const previewWidget = useMemo((): WidgetInstance | null => {
    if (!open) return null;
    const yMetrics = yFields.map((field) => ({
      field,
      aggregation: 'none' as const,
    }));
    const chartData =
      resultRows.length > 0
        ? buildChartDataFromRows(resultRows.slice(0, 200), {
            chartType,
            x: xField,
            groupField: yFields.length <= 1 ? groupField : undefined,
            yMetrics,
          })
        : { x: [], y: [], series: [] };

    return {
      id: 'visualize-preview',
      title: title || 'Preview',
      chartType: chartType as any,
      chartQuery: {
        x: xField,
        xGrain: xGrain || undefined,
        yMetrics,
        ...(yFields.length <= 1 && groupField
          ? { groupField, legend: groupField }
          : {}),
        ...(drillPath.length ? { drillPath } : {}),
        sortBy: 'x',
      },
      chartOptions: { showLegend: true, showDataLabel: false },
      chartData: chartData as any,
    };
  }, [open, resultRows, chartType, xField, yFields, groupField, xGrain, drillPath, title]);

  const canSubmit = useMemo(() => {
    if (!title.trim()) return false;
    if (target === 'dashboard' && !dashboardId) return false;
    if (chartType === 'table') return true;
    if (chartType !== 'stat' && chartType !== 'gauge' && !xField && columns.length > 0) return false;
    if (!yFields.length && columns.length > 0) return false;
    return true;
  }, [target, title, dashboardId, xField, yFields, columns.length, chartType]);

  const submit = () => {
    onConfirm({
      target,
      dashboardId: target === 'dashboard' ? dashboardId : undefined,
      chartType,
      dataMode,
      title: title.trim() || 'Query chart',
      xField,
      yFields,
      groupField: yFields.length <= 1 ? groupField : undefined,
      xGrain: xGrain || undefined,
      drillPath: drillPath.length ? drillPath : undefined,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-[920px]">
        <DialogHeader>
          <DialogTitle><UiText s="Visualize query" /></DialogTitle>
        </DialogHeader>
        <AicserUi>
          <div className="grid max-h-[75vh] items-start gap-5 overflow-y-auto md:grid-cols-[minmax(280px,340px)_1fr]">
            <div className="flex flex-col gap-3.5">
              <div>
                <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Destination" /></span>
                <Segmented
                  label={uiText("Destination")}
                  className="w-full"
                  value={target}
                  onChange={setTarget}
                  options={[
                    { value: 'dashboard', label: <span className="inline-flex items-center gap-1"><LayoutDashboard className="size-3.5" /> <UiText s="Studio" /></span> },
                    { value: 'chart-designer', label: <span className="inline-flex items-center gap-1"><LineChart className="size-3.5" /> <UiText s="Chart library" /></span> },
                  ]}
                />
              </div>

              {target === 'dashboard' && (
                <div>
                  <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Dashboard" /></span>
                  <DashboardLibrarySelect
                    value={dashboardId ?? null}
                    onChange={(id) => setDashboardId(id || undefined)}
                    placeholder={uiText("Select dashboard")}
                    defaultFacet="recent"
                    extraOptions={[{ value: CREATE_NEW_DASHBOARD_ID, label: 'Create new dashboard…' }]}
                  />
                </div>
              )}

              <div>
                <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Widget title" /></span>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
              </div>

              <div>
                <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Chart type" /></span>
                <Combobox value={chartType} options={chartTypeOptions} onChange={setChartType} />
              </div>

              <Separator />

              {showCategory && (
                <div>
                  <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Category (X-axis)" /></span>
                  <ClearableCombobox value={xField} onChange={setXField} options={columnOptions} placeholder={uiText("Select column")} />
                </div>
              )}

              {chartType === 'scatter' && (
                <div>
                  <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="X measure" /></span>
                  <ClearableCombobox value={xField} onChange={setXField} options={columnOptions} placeholder={uiText("Select numeric column")} />
                </div>
              )}

              {showDateGrain && (
                <div>
                  <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Date grain" /></span>
                  <NativeSelect className="w-full" value={xGrain || ''} onChange={(e) => setXGrain(e.target.value || undefined)}>
                    <NativeSelectOption value=""><UiText s="None (raw values)" /></NativeSelectOption>
                    {X_GRAIN_OPTIONS.filter((o) => o.value !== '').map((o) => (
                      <NativeSelectOption key={String(o.value)} value={String(o.value)}>{o.label}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
              )}

              <div>
                <span className="mb-1.5 block text-xs text-muted-foreground">
                  {isMetricOnly ? 'Metric' : singleY ? 'Value' : 'Values (Y-axis)'}
                </span>
                {singleY ? (
                  <ClearableCombobox
                    value={yFields[0]}
                    placeholder={uiText("Select measure column(s)")}
                    options={columnOptions}
                    onChange={(value) => setYFields(value ? [value] : [])}
                  />
                ) : (
                  <MultiCombobox
                    value={yFields}
                    placeholder={uiText("Select measure column(s)")}
                    options={columnOptions}
                    onChange={setYFields}
                  />
                )}
              </div>

              {showLegendBreak && (
                <div>
                  <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Legend (break by)" /></span>
                  <ClearableCombobox
                    value={groupField}
                    placeholder={uiText("Optional second dimension")}
                    options={columnOptions.filter((o) => o.value !== xField && !yFields.includes(o.value))}
                    onChange={setGroupField}
                  />
                </div>
              )}

              {showDrill && (
                <div>
                  <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Additional dimensions (drill)" /></span>
                  <MultiCombobox
                    value={drillPath}
                    placeholder={uiText("Optional drill hierarchy")}
                    options={columnOptions.filter((o) => o.value !== xField && o.value !== groupField && !yFields.includes(o.value))}
                    onChange={setDrillPath}
                  />
                </div>
              )}

              <div>
                <span className="mb-1.5 block text-xs text-muted-foreground"><UiText s="Data mode" /></span>
                <RadioGroup value={dataMode} onValueChange={(value) => setDataMode(value as BindDataMode)}>
                  <RadioGroupItem value="live"><Zap className="size-3.5" /> <UiText s="Live — refresh re-runs SQL" /></RadioGroupItem>
                  <RadioGroupItem value="snapshot" disabled={!hasResultRows}><Camera className="size-3.5" /> <UiText s="Snapshot — freeze current rows" /></RadioGroupItem>
                </RadioGroup>
                {!hasResultRows && (
                  <Alert className="mt-2" title={uiText("Run the query for preview and Snapshot mode.")} />
                )}
              </div>
            </div>

            <div className="min-h-[320px] rounded-lg border bg-card p-3">
              <h3 className="mb-2 text-[13px] font-semibold"><UiText s="Preview" /></h3>
              {!resultRows.length ? (
                <div className="p-6 text-center text-[13px] text-muted-foreground">
                  <UiText s="Run your query to see a live preview here." />
                </div>
              ) : previewWidget ? (
                <div className="h-[300px]">
                  <WidgetPreview widget={previewWidget} readOnly compactPreview minHeight={280} />
                </div>
              ) : null}
            </div>
          </div>
        </AicserUi>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}><UiText s="Cancel" /></Button>
          <Button type="button" disabled={!canSubmit || confirming} onClick={submit}>
            {confirming ? <Spinner /> : null}
            {target === 'dashboard' ? 'Add to dashboard' : 'Open in Chart library'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default QueryVisualizeModal;
