'use client';

import { CheckboxField, ShelfSelect } from './FormFields';
import React, { useState, useEffect, useMemo } from 'react';
import { useDataSource } from '@/hooks/useDataSources';
import { Code, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { AicserUi, AicserUiInline } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Alert } from '@/components/aicser-ui/alert';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Spinner } from '@/components/aicser-ui/spinner';
import { ChartAnalytics } from './ChartAnalytics';
import { ChartTextFields } from './ChartTextFields';
import { ChartNotesFields } from './ChartNotesFields';
import { ChartInlineEditor } from './ChartInlineEditor';
import { useWidgetProperties } from '../hooks/useWidgetProperties';
import { ChartOptions } from './ChartOptions';
import { ChartDesignControls } from './ChartDesignControls';
import { ChartSpecificFields } from './ChartSpecificFields';
import { SavedQueryPicker } from './SavedQueryPicker';
import { SavedQuerySqlEditor } from './SavedQuerySqlEditor';
import { AvailableFieldsPanel } from './AvailableFieldsPanel';
import { PpLabel } from './PpLabel';
import { PageFilterValueSelect } from './PageFilterValueSelect';
import { RelatedJoinsPicker } from './RelatedJoinsPicker';
import { useDashboardStore } from '../stores/useDashboardStore';
import { useChartDesignerStore } from '@/app/(dashboard)/chart-designer/stores/useChartDesignerStore';
import type { DashboardFilter } from '@/types/dashboard';
import type { RuntimeFilter } from '../utils/filterOperators';
import { getDashboardFieldDragData, isDashboardFieldDrag } from '../utils/dashboardFieldDrag';
import { enhancedDataService } from '@/services/enhancedDataService';
import { useTranslations } from 'next-intl';
import { CollapsedRail, PanelToggle } from '@/components/layout/SidePanel';
import { isContentWidgetType, isControlWidgetType } from './widgetPropertyProfile';
import { duplicateKpis, isEmptyDataWidget, kpiSignature, planEmptyWidgetBindings, planKpiVariety } from '../utils/bindEmptyWidgets';
import { AUTO_TITLE_KEY, deriveAutoTitle, isAutoTitle } from '../utils/widgetAutoTitle';
import { buildDashboardChartTypeSwitcherOptions } from './dashboardChartTypeSwitcher';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { isSafeChartTypeSwitchTarget } from '@/components/charts/chartTypeCatalog';
import { chartDescription, chartSource, sourcePatch } from '../utils/chartAnnotations';
import { WidgetTextField } from './WidgetTextField';
import { runsOwnSql } from '../utils/chartQueryMode';
import { useProjectStore } from '@/stores/useProjectStore';
import './PropertiesPanel.css';
import { dialog } from '@/lib/ui/dialog';

interface PropertiesPanelProps {
  selectedWidget: any;
  selectedWidgetId: string | null;
  widgets: any[];
  setWidgets: (next: any) => void;
  removeWidget: (id: string) => void;
  isCollapsed: boolean;
  onCollapse?: () => void;
  /** Folded with a way back: the panel shows as a rail (the same one every workspace uses). */
  onExpand?: () => void;
  isDesigner?: boolean;
  // Dashboard pages — passed through to ChartSpecificFields (analytics tab)
  dashboardPages?: { id: string; name: string }[];
  // Filters tab props
  globalFiltersConfig?: DashboardFilter[];
  pageFiltersConfig?: DashboardFilter[];
  runtimeFilters?: RuntimeFilter[];
  onRuntimeFiltersChange?: (filters: RuntimeFilter[]) => void;
  /** Opens Manage filters (page/global) from empty Filters state. */
  onOpenManageFilters?: () => void;
  /** Opens Data Modeling when a multi-table source has no relationships yet. */
  onOpenDataModeling?: () => void;
  /** Selects a widget on the canvas (the board checklist shown when nothing is selected). */
  onSelectWidget?: (id: string) => void;
}

export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  selectedWidget,
  selectedWidgetId,
  widgets,
  setWidgets,
  isCollapsed,
  onCollapse,
  onExpand,
  removeWidget,
  isDesigner = false,
  dashboardPages = [],
  globalFiltersConfig = [],
  pageFiltersConfig = [],
  runtimeFilters = [],
  onRuntimeFiltersChange,
  onOpenManageFilters,
  onOpenDataModeling,
  onSelectWidget,
}) => {
  const {
    dataSources,
    selectedTableColumns,
    availableTables,
    effectiveTableName,
    handleDataSourceChange,
    isLoading,
    updateWidgetRoot,
    updateChartQuery,
    applyDroppedField,
    applySlicerChanges,
    forceSyncChart,
    bindSavedQuery,
    savedQueryColumnsLoading,
    schemaLoading,
    isSqlBoundWidget,
  } = useWidgetProperties({ selectedWidget, selectedWidgetId, widgets, setWidgets, isDesigner });

  const dashUpdateChartAndFetchData = useDashboardStore((s) => s.updateChartAndFetchData);
  const desUpdateChartAndFetchData = useChartDesignerStore((s) => s.updateChartAndFetchData);
  const persistChartMeta = isDesigner ? desUpdateChartAndFetchData : dashUpdateChartAndFetchData;

  // The SQL box shows SQL only when SQL is what runs (same rule as the server).
  const sqlBound = Boolean(isSqlBoundWidget || (selectedWidget && runsOwnSql(selectedWidget)));
  const [sqlEditorOpen, setSqlEditorOpen] = useState(false);
  /** Types that need a different data shape stay out of the way until asked for. */
  const [showAllChartTypes, setShowAllChartTypes] = useState(false);
  /** In the Designer the thing is a chart; on a dashboard it's a card on the page. */
  const deleteLabelKey = isDesigner ? 'delete_chart' : 'delete_widget';
  /** The X axis has an order (dates, numbers), so a trend or an "unusual" point means something. */
  const orderedXAxis = React.useMemo(() => {
    const q = (selectedWidget?.chartQuery || {}) as Record<string, unknown>;
    if (selectedWidget?.chartType === 'scatter' || q.xGrain) return true;
    const type = String(
      (selectedTableColumns || []).find((c: any) => c.value === q.x)?.type || '',
    ).toUpperCase();
    return type.includes('DATE') || type.includes('TIME');
  }, [selectedWidget?.chartType, selectedWidget?.chartQuery, selectedTableColumns]);
  const tDash = useTranslations('dashboards');
  const eeEnabled = isEnterpriseEdition();
  const [applyLoading, setApplyLoading] = useState(false);
  const activeDashboardId = useDashboardStore((s) => s.activeDashboardId);
  const storeUpdateWidget = useDashboardStore((s) => s.updateWidget);
  const storeCreateChartAndFetchData = useDashboardStore((s) => s.createChartAndFetchData);
  const tStory = useTranslations('dashboards_page');
  /** Titles layouts give their empty slots ("KPI", "Trend"…), translated. */
  const kpiPlaceholders = React.useMemo(
    () =>
      ['story_slot_kpi', 'story_slot_trend', 'story_slot_compare', 'story_slot_share', 'story_slot_detail'].map((k) =>
        tStory(k as never),
      ),
    [tStory],
  );
  const [bindingEmpty, setBindingEmpty] = useState(false);

  // F-DASH-03: once this widget has a table, offer to give every still-empty widget the same data.
  const emptyOtherWidgets = useMemo(
    () => (widgets || []).filter((w: any) => w?.id !== selectedWidgetId && isEmptyDataWidget(w)),
    [widgets, selectedWidgetId],
  );
  const selectedSourceId = selectedWidget?.dataSourceId as string | undefined;
  const selectedTable = (selectedWidget?.chartQuery?.tableName as string | undefined) || effectiveTableName;
  const canBindEmpty =
    !isDesigner && !sqlBound && Boolean(selectedSourceId && selectedTable) && emptyOtherWidgets.length > 0;

  const bindEmptyWidgets = async () => {
    if (!selectedSourceId || !selectedTable) return;
    const columns = (selectedTableColumns || [])
      .filter((c: any) => !String(c.value).includes('.'))
      .map((c: any) => ({ name: String(c.value), type: String(c.type || '') }));
    const placeholders = new Set(
      ['story_slot_kpi', 'story_slot_trend', 'story_slot_compare', 'story_slot_share', 'story_slot_detail'].map((k) =>
        tStory(k as any),
      ),
    );
    const plan = planEmptyWidgetBindings(
      emptyOtherWidgets,
      { dataSourceId: selectedSourceId, tableName: selectedTable },
      columns,
      {
        placeholderTitles: placeholders,
        taken: (widgets || []).flatMap((w: any) =>
          Array.isArray(w?.chartQuery?.yMetrics) ? w.chartQuery.yMetrics : [],
        ),
      },
    );
    setBindingEmpty(true);
    try {
      for (const b of plan) {
        const w = emptyOtherWidgets.find((x: any) => x.id === b.id);
        if (!w) continue;
        // Placeholder titles become automatic ones, which then follow later edits and type switches.
        const title = b.title
          ? deriveAutoTitle({ ...w, chartQuery: b.chartQuery }, tStory as never) || b.title
          : undefined;
        const patch = {
          dataSourceId: b.dataSourceId,
          chartQuery: b.chartQuery,
          ...(title
            ? { title, chartOptions: { ...(w.chartOptions || {}), [AUTO_TITLE_KEY]: title } }
            : {}),
        };
        storeUpdateWidget(b.id, patch);
        // eslint-disable-next-line no-await-in-loop -- one at a time keeps DB connections calm
        await (w.chartId
          ? dashUpdateChartAndFetchData(b.id, patch)
          : storeCreateChartAndFetchData({ ...w, ...patch }));
      }
    } finally {
      setBindingEmpty(false);
    }
  };

  // KPI cards that show the same number as another card (older "Use this data" runs, copies).
  // One click gives each repeat something new from the same table; Undo puts them back.
  const repeatedKpis = React.useMemo(() => {
    const sig = selectedWidget ? kpiSignature(selectedWidget) : null;
    if (!sig || isDesigner) return [];
    const all = (widgets || []) as any[];
    const group = all.filter((w) => kpiSignature(w) === sig);
    return group.length > 1 ? duplicateKpis(group) : [];
  }, [selectedWidget, widgets, isDesigner]);

  // Only offered when the table has something new for at least one repeat.
  const kpiVarietyPlan = React.useMemo(() => {
    if (!repeatedKpis.length) return [];
    const columns = (selectedTableColumns || [])
      .filter((c: any) => !String(c.value).includes('.'))
      .map((c: any) => ({ name: String(c.value), type: String(c.type || '') }));
    const taken = (widgets || []).flatMap((w: any) => (Array.isArray(w?.chartQuery?.yMetrics) ? w.chartQuery.yMetrics : []));
    return planKpiVariety(repeatedKpis, columns, taken);
  }, [repeatedKpis, selectedTableColumns, widgets]);

  const varyRepeatedKpis = async () => {
    const plan = kpiVarietyPlan;
    if (!plan.length) return;
    const before = plan.map((b) => {
      const w = (widgets || []).find((x: any) => x.id === b.id) as any;
      return { id: b.id, chartQuery: w.chartQuery, title: w.title, chartOptions: w.chartOptions };
    });
    const apply = async (patches: Array<{ id: string; patch: Record<string, unknown> }>) => {
      for (const { id, patch } of patches) {
        storeUpdateWidget(id, patch);
        // eslint-disable-next-line no-await-in-loop -- one at a time keeps DB connections calm
        await dashUpdateChartAndFetchData(id, patch);
      }
    };
    setBindingEmpty(true);
    try {
      await apply(
        plan.map((b) => {
          const w = before.find((x) => x.id === b.id)!;
          const next = { ...w, chartQuery: b.chartQuery } as any;
          // A placeholder or automatic title follows the new metric; a typed one is kept.
          const title = isAutoTitle(w as any, kpiPlaceholders) ? deriveAutoTitle(next, tStory as never) : null;
          return {
            id: b.id,
            patch: {
              chartQuery: b.chartQuery,
              ...(title ? { title, chartOptions: { ...(w.chartOptions || {}), [AUTO_TITLE_KEY]: title } } : {}),
            },
          };
        }),
      );
    } finally {
      setBindingEmpty(false);
    }
    const key = 'kpi-repeats-varied';
    message.open({
      key,
      type: 'success',
      duration: 6,
      content: (
        <AicserUiInline>
          <span>
            {tDash('kpi_repeats_varied', { count: plan.length })}{' '}
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                message.destroy(key);
                void apply(
                  before.map((b) => ({
                    id: b.id,
                    patch: { chartQuery: b.chartQuery, title: b.title, chartOptions: b.chartOptions },
                  })),
                );
              }}
            >
              {tDash('undo')}
            </Button>
          </span>
        </AicserUiInline>
      ),
    });
  };

  const fetchFilterOptions = React.useCallback(
    async (
      field: string,
      dataSourceId: string,
      ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string },
    ) => {
      // Designer has no dashboard — page-filter pickers are unavailable there.
      if (!activeDashboardId) return [];
      const { chartService } = await import('../services/chartService');
      return chartService.getFilterOptions(activeDashboardId, field, dataSourceId, {
        tableName: ctx?.tableName,
        runtimeFilters: ctx?.runtimeFilters,
        excludeField: ctx?.excludeField,
      });
    },
    [activeDashboardId],
  );

  const fetchVisualDistinctValues = React.useCallback(
    async (field: string) => {
      const dsId = selectedWidget?.dataSourceId;
      if (!dsId) return [];
      try {
        const { normalizeFilterOptions, unwrapFilterOptionsResponse } = await import(
          '../utils/filterOperators'
        );

        // SQL-bound: distincts from the query result, not a physical table.
        // Works in Chart Designer without a dashboard id.
        if (sqlBound) {
          let sql =
            typeof selectedWidget?.chartOptions?.sample_sql === 'string'
              ? selectedWidget.chartOptions.sample_sql.trim()
              : '';
          const sqid = selectedWidget?.chartQuery?.saved_query_id;
          if (sqid) {
            const { fetchApi } = await import('@/utils/api');
            const { savedQueriesPath } = await import('@/utils/savedQueriesPath');
            const res = await fetchApi(savedQueriesPath());
            const list =
              (res as { items?: Array<{ id?: string | number; sql?: string }> })?.items || [];
            const found = list.find((q) => String(q.id) === String(sqid));
            if (found?.sql) sql = found.sql;
          }
          if (sql) {
            const safeField = String(field).replace(/"/g, '""');
            const distinctSql = `SELECT DISTINCT "${safeField}" AS v FROM (${sql.replace(/;+\s*$/, '')}) AS _aicser_f WHERE "${safeField}" IS NOT NULL LIMIT 500`;
            const result = await enhancedDataService.executeMultiEngineQuery(
              distinctSql,
              String(dsId),
            );
            const rows = (result as { data?: Array<Record<string, unknown>> })?.data || [];
            const values = rows
              .map((r) => r.v ?? r.V ?? Object.values(r)[0])
              .filter((v) => v != null && String(v).trim() !== '')
              .map((v) => ({ label: String(v), value: String(v) }));
            if (values.length) return values;
          }
        }

        // Table mode on a dashboard: use dashboard filter-options (scoped).
        if (activeDashboardId) {
          const { chartService } = await import('../services/chartService');
          const raw = await chartService.getFilterOptions(activeDashboardId, field, String(dsId), {
            tableName: selectedWidget?.chartQuery?.tableName,
          });
          return normalizeFilterOptions(unwrapFilterOptionsResponse(raw));
        }

        // Designer table mode: DISTINCT via adhoc SQL on the mapped table.
        const tableName = selectedWidget?.chartQuery?.tableName;
        if (tableName) {
          const safeTable = String(tableName).replace(/"/g, '""');
          const safeField = String(field).replace(/"/g, '""');
          const distinctSql = `SELECT DISTINCT "${safeField}" AS v FROM "${safeTable}" WHERE "${safeField}" IS NOT NULL LIMIT 500`;
          const result = await enhancedDataService.executeMultiEngineQuery(
            distinctSql,
            String(dsId),
          );
          const rows = (result as { data?: Array<Record<string, unknown>> })?.data || [];
          return rows
            .map((r) => r.v ?? r.V ?? Object.values(r)[0])
            .filter((v) => v != null && String(v).trim() !== '')
            .map((v) => ({ label: String(v), value: String(v) }));
        }
        return [];
      } catch {
        return [];
      }
    },
    [
      activeDashboardId,
      selectedWidget?.dataSourceId,
      selectedWidget?.chartQuery?.tableName,
      selectedWidget?.chartQuery?.saved_query_id,
      selectedWidget?.chartOptions?.sample_sql,
      sqlBound,
    ],
  );

  const confirmDataSourceChange = (dataSourceId: string) => {
    if (!dataSourceId) {
      handleDataSourceChange(dataSourceId);
      return;
    }
    if (sqlBound && String(selectedWidget?.dataSourceId || '') !== String(dataSourceId)) {
      dialog.confirm({
        title: tDash('ds_change_sql_title'),
        content: tDash('ds_change_sql_body'),
        okText: tDash('ds_change_sql_ok'),
        okButtonProps: { danger: true },
        cancelText: tDash('switch_to_table_cancel'),
        onOk: () => handleDataSourceChange(dataSourceId),
      });
      return;
    }
    handleDataSourceChange(dataSourceId);
  };

  // A chart can point at a source outside the current project's list (built elsewhere, or
  // moved). Name it instead of showing its raw id.
  const boundSourceId = selectedWidget?.dataSourceId ? String(selectedWidget.dataSourceId) : null;
  const boundSourceListed = !boundSourceId || (dataSources || []).some((ds: any) => String(ds.id) === boundSourceId);
  const { dataSource: unlistedSource, error: unlistedSourceError } = useDataSource(
    boundSourceListed ? null : boundSourceId,
  );
  // "Another project's data" only when the source really belongs to another project: a source can be
  // missing from this project's list for other reasons (one made without its organization was), and the
  // panel then called this project's own source foreign while its chart ran normally.
  const currentProjectId = useProjectStore((s) => s.currentProject?.id);
  const unlistedProjectId = (unlistedSource as { project_id?: string; projectId?: string } | undefined)?.project_id
    ?? (unlistedSource as { projectId?: string } | undefined)?.projectId;
  const sourceFromOtherProject = Boolean(
    !boundSourceListed && unlistedSource && unlistedProjectId && currentProjectId
      && String(unlistedProjectId) !== String(currentProjectId),
  );
  const dataSourceOptions = [
    ...(dataSources || []).map((ds: any) => ({
      value: String(ds.id),
      label: ds.name || ds.id,
    })),
    ...(!boundSourceListed && boundSourceId
      ? [{
          value: boundSourceId,
          label: unlistedSource?.name
            ? sourceFromOtherProject
              ? tDash('data_source_other_project', { name: unlistedSource.name })
              : unlistedSource.name
            : unlistedSourceError
              ? tDash('data_source_unavailable')
              : '…',
        }]
      : []),
  ];

  const tableOptions = (availableTables || []).map((t: string) => ({
    value: t,
    label: t,
  }));

  // Local pending state — committed on Apply Changes
  const [pendingTitle, setPendingTitle] = useState<string>('');
  const [pendingChartType, setPendingChartType] = useState<string>('bar');
  // Slicer-specific pending state
  const [pendingSlicerField, setPendingSlicerField] = useState<string | undefined>(undefined);
  const [pendingSlicerFields, setPendingSlicerFields] = useState<string[]>([]);
  const [pendingSlicerMode, setPendingSlicerMode] = useState<string>('single');

  const isSlicer = isControlWidgetType(selectedWidget?.chartType);
  /** Narrative / media blocks — no data mapping (Notion / Looker content widgets). */
  const isContentBlock = isContentWidgetType(selectedWidget?.chartType);

  // Safe switch targets (core 8) plus the widget's own current type if it's one of the
  // extended 7 (e.g. AI-authored Geo/Heatmap) — keeps that button visible/active instead of
  // offering a switch that would silently break the widget's data. See dashboardChartTypeSwitchTargets.
  // A placeholder title ("Line" on a bar, "KPI" on a pie) gets a data-based suggestion, one
  // click to accept; nothing is renamed behind the user's back.
  const suggestedTitle = React.useMemo(() => {
    if (!selectedWidget || isSlicer || isContentBlock) return null;
    if (!isAutoTitle(selectedWidget, kpiPlaceholders)) return null;
    const derived = deriveAutoTitle(selectedWidget, tStory as never);
    return derived && derived !== pendingTitle ? derived : null;
  }, [selectedWidget, isSlicer, isContentBlock, tStory, pendingTitle, kpiPlaceholders]);

  const chartTypeSwitcherOptions = useMemo(
    () => buildDashboardChartTypeSwitcherOptions(selectedWidget?.chartType, selectedWidget?.chartQuery as never),
    [selectedWidget?.chartType, selectedWidget?.chartQuery],
  );

  // Sync pending state when widget selection changes
  useEffect(() => {
    if (!selectedWidget) return;
    setPendingTitle(selectedWidget.title || '');
    setPendingChartType(selectedWidget.chartType || 'bar');
    // Slicer
    const slicerFields = Array.isArray((selectedWidget.chartQuery as any)?.fields)
      ? ((selectedWidget.chartQuery as any).fields as unknown[]).map(String).filter(Boolean)
      : [];
    const slicerField = (selectedWidget.chartQuery as any)?.field || selectedWidget.chartQuery?.x;
    setPendingSlicerField(slicerField);
    setPendingSlicerFields(slicerFields.length > 0 ? slicerFields : slicerField ? [String(slicerField)] : []);
    setPendingSlicerMode((selectedWidget.chartQuery as any)?.mode || 'single');
  }, [selectedWidgetId, selectedWidget]);

  const hasWidget = Boolean(selectedWidget && selectedWidgetId);

  // Auto-commit title so Apply is only needed to force refresh
  useEffect(() => {
    if (!hasWidget || isDesigner || isSlicer) return;
    const current = selectedWidget?.title || '';
    if (pendingTitle === current) return;
    const timer = window.setTimeout(() => {
      updateWidgetRoot('title', pendingTitle);
      // Persist title to the library chart (local-only update was lost on reload).
      if (selectedWidgetId && selectedWidget?.chartId) {
        void persistChartMeta(selectedWidgetId, { title: pendingTitle });
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    pendingTitle,
    hasWidget,
    isDesigner,
    isSlicer,
    selectedWidget?.title,
    selectedWidget?.chartId,
    selectedWidgetId,
    updateWidgetRoot,
    persistChartMeta,
  ]);

  // Auto-commit slicer field/mode (title still via pendingTitle effect above when not slicer-only)
  useEffect(() => {
    if (!hasWidget || !isSlicer) return;
    const fields =
      pendingSlicerFields.length > 0
        ? pendingSlicerFields
        : pendingSlicerField
          ? [pendingSlicerField]
          : [];
    const curFields = Array.isArray((selectedWidget?.chartQuery as any)?.fields)
      ? ((selectedWidget.chartQuery as any).fields as string[]).map(String)
      : selectedWidget?.chartQuery?.x
        ? [String(selectedWidget.chartQuery.x)]
        : [];
    const curMode = (selectedWidget?.chartQuery as any)?.mode || 'single';
    const titleSame = pendingTitle === (selectedWidget?.title || '');
    const fieldsSame =
      fields.length === curFields.length && fields.every((f, i) => f === curFields[i]);
    const modeSame = pendingSlicerMode === curMode;
    if (titleSame && fieldsSame && modeSame) return;
    const timer = window.setTimeout(() => {
      applySlicerChanges({
        title: pendingTitle,
        field: fields[0],
        fields,
        mode: pendingSlicerMode,
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    hasWidget,
    isSlicer,
    pendingTitle,
    pendingSlicerField,
    pendingSlicerFields,
    pendingSlicerMode,
    selectedWidget?.title,
    selectedWidget?.chartQuery,
    applySlicerChanges,
  ]);

  // selectedTableColumns is already {label, value, type}[] from useWidgetProperties
  const columnOptions = selectedTableColumns || [];

  const switchSqlToTable = () => {
    setSqlEditorOpen(false);
    void bindSavedQuery(undefined);
    updateWidgetRoot('chartOptions', {
      ...(selectedWidget?.chartOptions || {}),
      sample_sql: undefined,
      __prefetchedChartData: undefined,
      __echartsSnapshot: undefined,
    });
  };

  const setDatasetMode = (mode: string | number) => {
    if (mode === 'table') {
      if (sqlBound) {
        dialog.confirm({
          title: tDash('switch_to_table_title'),
          content: tDash('switch_to_table_body'),
          okText: tDash('switch_to_table_ok'),
          okButtonProps: { danger: true },
          cancelText: tDash('switch_to_table_cancel'),
          onOk: () => switchSqlToTable(),
        });
      } else {
        // Nothing was bound to SQL yet: just close the editor and keep the table's fields.
        setSqlEditorOpen(false);
      }
      return;
    }
    if (mode === 'query' && !sqlBound) {
      setSqlEditorOpen(true);
    }
  };

  const handleApply = async () => {
    if (!hasWidget) return;

    if (isSlicer) {
      const fields =
        pendingSlicerFields.length > 0
          ? pendingSlicerFields
          : pendingSlicerField
            ? [pendingSlicerField]
            : [];
      applySlicerChanges({
        title: pendingTitle,
        field: fields[0],
        fields,
        mode: pendingSlicerMode,
      });
      return;
    }

    // Force persist/refetch so Build/Format edits recompute (clears pin freeze / failed-query blocks).
    setApplyLoading(true);
    try {
      const titleForSync = isDesigner ? selectedWidget?.title || pendingTitle : pendingTitle;
      await forceSyncChart({ title: titleForSync });
    } catch (err) {
      console.error('Refresh chart failed:', err);
    } finally {
      setApplyLoading(false);
    }
  };

  // ── Build tab ────────────────────────────────────────────────────────────────
  const contentBlockLabel =
    selectedWidget?.chartType === 'text'
      ? tDash('type_text')
      : selectedWidget?.chartType === 'image'
        ? tDash('type_image')
        : selectedWidget?.chartType === 'embed'
          ? tDash('type_embed')
          : selectedWidget?.chartType === 'divider'
            ? tDash('type_divider')
            : selectedWidget?.chartType;

  // Nothing selected: what is left to do on this board, one click from each widget.
  const widgetsNeedingData = !isDesigner ? (widgets || []).filter((w: any) => isEmptyDataWidget(w)) : [];
  const boardChecklist = (
    <div className="pp-board">
      <div className="pp-board-summary">{tDash('board_widget_count', { count: (widgets || []).length })}</div>
      {widgetsNeedingData.length > 0 && onSelectWidget ? (
        <>
          <PpLabel>{tDash('board_needs_data', { count: widgetsNeedingData.length })}</PpLabel>
          <ul className="pp-board-list">
            {widgetsNeedingData.map((w: any) => (
              <li key={w.id}>
                <button type="button" className="pp-board-item" onClick={() => onSelectWidget(w.id)}>
                  <span className="pp-board-item-title">{w.title || tDash('untitled_widget')}</span>
                  <span className="pp-board-item-action">{tDash('board_choose_data')}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="pp-empty-state pp-board-prompt">{tDash('select_widget_prompt')}</div>
    </div>
  );

  const buildTab = (
    <div className="properties-panel-body">
      {!hasWidget ? (
        isDesigner ? <div className="pp-empty-state">{tDash('select_widget_prompt')}</div> : boardChecklist
      ) : isContentBlock ? (
        <>
          {!isDesigner && (
            <div>
              <PpLabel>{tDash('widget_title_label')}</PpLabel>
              <Input
                className="h-7"
                value={pendingTitle}
                onChange={(e) => setPendingTitle(e.target.value)}
                placeholder={tDash('widget_title_placeholder')}
              />
            </div>
          )}
          <div className="pp-format-section">
            <PpLabel>{tDash('block_type_label')}</PpLabel>
            <div className="mb-2 text-xs text-muted-foreground">
              {contentBlockLabel}
            </div>
            <div className="text-xs text-muted-foreground">
              {tDash('content_block_build_hint')}
            </div>
          </div>
        </>
      ) : (
        <>
          {!isDesigner && (
            <div>
              <PpLabel>{tDash('widget_title_label')}</PpLabel>
              <Input
                className="h-7"
                value={pendingTitle}
                onChange={(e) => setPendingTitle(e.target.value)}
                placeholder={tDash('widget_title_placeholder')}
              />
              {suggestedTitle ? (
                <div className="pp-title-suggestion">
                  {tDash('title_suggestion')}{' '}
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => {
                      setPendingTitle(suggestedTitle);
                      updateWidgetRoot('chartOptions', {
                        ...(selectedWidget?.chartOptions || {}),
                        [AUTO_TITLE_KEY]: suggestedTitle,
                      });
                    }}
                  >
                    {suggestedTitle}
                  </Button>
                </div>
              ) : null}
              {kpiVarietyPlan.length > 0 ? (
                <div className="pp-title-suggestion pp-kpi-repeats">
                  {tDash('kpi_repeats', { count: repeatedKpis.length + 1 })}{' '}
                  <Button variant="link" size="sm" disabled={bindingEmpty} onClick={varyRepeatedKpis}>
                    {bindingEmpty ? <Spinner className="size-3" /> : null}
                    {tDash('kpi_repeats_fix')}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
          {!isDesigner && (
            <>
              <WidgetTextField
                key={`description-${selectedWidgetId}`}
                label={tDash('widget_description_label')}
                placeholder={tDash('inline_add_description')}
                value={chartDescription(selectedWidget.chartOptions)}
                onSave={(v) => updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), subtitle: v })}
              />
              <WidgetTextField
                key={`source-${selectedWidgetId}`}
                label={tDash('widget_source_label')}
                placeholder={tDash('inline_add_source')}
                value={chartSource(selectedWidget.chartOptions)}
                onSave={(v) =>
                  updateWidgetRoot('chartOptions', sourcePatch(selectedWidget.chartOptions, v))
                }
              />
            </>
          )}

          <div>
            <PpLabel>{tDash('data_source_label')}</PpLabel>
            <ShelfSelect
              className={sourceFromOtherProject ? 'rounded-md ring-1 ring-destructive' : undefined}
              value={selectedWidget?.dataSourceId ? String(selectedWidget.dataSourceId) : undefined}
              onChange={(val) => confirmDataSourceChange(val ? String(val) : '')}
              options={dataSourceOptions}
              placeholder={tDash('data_source_placeholder')}
              loading={isLoading}
              allowClear
              showSearch
            />
            {sourceFromOtherProject ? (
              <Alert variant="destructive" className="mt-1.5">
                {tDash('data_source_other_project_blocked')}
              </Alert>
            ) : null}
          </div>

          {!isSlicer && selectedWidget?.dataSourceId ? (
            <div>
              <PpLabel>{tDash('dataset_label')}</PpLabel>
              <Segmented
                label={tDash('dataset_label')}
                size="sm"
                className="w-full"
                value={sqlBound || sqlEditorOpen ? 'query' : 'table'}
                options={[
                  {
                    value: 'table',
                    label: (
                      <Tooltip>
                        <TooltipTrigger asChild><span>{tDash('dataset_table')}</span></TooltipTrigger>
                        <TooltipContent>{tDash('dataset_table_tip')}</TooltipContent>
                      </Tooltip>
                    ),
                  },
                  {
                    value: 'query',
                    label: (
                      <Tooltip>
                        <TooltipTrigger asChild><span>{tDash('dataset_query')}</span></TooltipTrigger>
                        <TooltipContent>{tDash('dataset_query_tip')}</TooltipContent>
                      </Tooltip>
                    ),
                  },
                ]}
                onChange={setDatasetMode}
              />
            </div>
          ) : null}

          {/* The data first (Datawrapper / Looker Studio order): which visuals fit depends on it. */}
          {!isSlicer ? (
                <div>
                  <PpLabel>{tDash('chart_type_label')}</PpLabel>
                  <div className="pp-chart-type-row">
                    {chartTypeSwitcherOptions
                      .filter((o) => !o.disabled || showAllChartTypes)
                      .map(({ type, icon, label, disabled, disabledReason }) => {
                        const name = tDash.has(`chart_type_name_${type}` as never)
                          ? tDash(`chart_type_name_${type}` as never)
                          : label;
                        const tip = disabled
                          ? tDash.has(`chart_type_needs_${type}` as never)
                            ? tDash('chart_type_needs', {
                                chart: name,
                                needs: tDash(`chart_type_needs_${type}` as never),
                              })
                            : disabledReason || name
                          : null;
                        const control = (
                          <span className="pp-chart-type-btn-wrap">
                            <button
                              type="button"
                              className={`pp-chart-type-btn${pendingChartType === type ? ' active' : ''}${disabled ? ' is-disabled' : ''}`}
                              disabled={disabled}
                              onClick={() => {
                                if (disabled) return;
                                setPendingChartType(type);
                                updateWidgetRoot('chartType', type);
                              }}
                              aria-pressed={pendingChartType === type}
                              aria-disabled={disabled || undefined}
                            >
                              <span className="pp-chart-type-icon" aria-hidden>
                                {icon}
                              </span>
                              <span className="pp-chart-type-name">{name}</span>
                            </button>
                          </span>
                        );
                        return tip ? (
                          <Tooltip key={type}>
                            <TooltipTrigger asChild>{control}</TooltipTrigger>
                            <TooltipContent>{tip}</TooltipContent>
                          </Tooltip>
                        ) : (
                          <React.Fragment key={type}>{control}</React.Fragment>
                        );
                      })}
                  </div>
                  {chartTypeSwitcherOptions.some((o) => o.disabled) ? (
                    <Button
                      variant="link"
                      size="sm"
                      className="pp-chart-type-more"
                      onClick={() => setShowAllChartTypes((v) => !v)}
                    >
                      {showAllChartTypes
                        ? tDash('chart_types_fewer')
                        : tDash('chart_types_more', { count: chartTypeSwitcherOptions.filter((o) => o.disabled).length })}
                    </Button>
                  ) : null}
                </div>
          ) : null}


          {!isSlicer && (sqlBound || sqlEditorOpen) && (
            <>
              <SavedQueryPicker
                value={selectedWidget?.chartQuery?.saved_query_id}
                onChange={(id, snap) => {
                  void bindSavedQuery(id, snap);
                }}
                labelExtra={
                  !sqlBound && !sqlEditorOpen ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => setSqlEditorOpen(true)}
                          aria-label={tDash('write_custom_sql')}
                        >
                          <Code />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{tDash('write_custom_sql')}</TooltipContent>
                    </Tooltip>
                  ) : null
                }
              />
              {(sqlBound || sqlEditorOpen) && (
                <SavedQuerySqlEditor
                  savedQueryId={selectedWidget?.chartQuery?.saved_query_id}
                  sampleSql={
                    typeof selectedWidget?.chartOptions?.sample_sql === 'string'
                      ? selectedWidget.chartOptions.sample_sql
                      : null
                  }
                  dataSourceId={selectedWidget?.dataSourceId}
                  chartTitle={isDesigner ? selectedWidget?.title : pendingTitle || selectedWidget?.title}
                  forceShow={sqlEditorOpen}
                  onSavedQueryBound={(id, snap) => bindSavedQuery(id, snap)}
                  onSampleSqlChange={(sql) =>
                    updateWidgetRoot('chartOptions', {
                      ...(selectedWidget?.chartOptions || {}),
                      sample_sql: sql,
                    })
                  }
                  onAfterSave={async () => {
                    if (selectedWidgetId) {
                      await forceSyncChart();
                    }
                  }}
                  onSwitchToTable={switchSqlToTable}
                />
              )}
            </>
          )}

          {!sqlBound && !sqlEditorOpen && !selectedWidget?.chartQuery?.saved_query_id && tableOptions.length > 0 && (
            <div>
              <PpLabel>{tDash('table_label')}</PpLabel>
              <ShelfSelect
                showSearch
                value={effectiveTableName ?? (selectedWidget as any)?.chartQuery?.tableName}
                onChange={(val) => {
                  setSqlEditorOpen(false);
                  updateChartQuery('tableName', val);
                  if (selectedWidget?.chartOptions?.sample_sql) {
                    updateWidgetRoot('chartOptions', {
                      ...(selectedWidget.chartOptions || {}),
                      sample_sql: undefined,
                    });
                  }
                }}
                options={tableOptions}
                placeholder={tDash('table_placeholder')}
                loading={schemaLoading}
                allowClear={tableOptions.length > 1}
              />
            </div>
          )}

          {canBindEmpty ? (
            <Alert
              variant="info"
              className="mt-2"
              title={tDash('bind_empty_widgets_title', { count: emptyOtherWidgets.length })}
              action={
                <Button size="sm" disabled={bindingEmpty} onClick={() => void bindEmptyWidgets()}>
                  {bindingEmpty ? <Spinner className="size-3" /> : null}
                  {tDash('bind_empty_widgets_cta')}
                </Button>
              }
            />
          ) : null}

          {hasWidget && isSlicer && (columnOptions.length > 0 || savedQueryColumnsLoading || schemaLoading) ? (
            <AvailableFieldsPanel
              columns={columnOptions}
              dataSourceId={selectedWidget?.dataSourceId}
              tableName={selectedWidget?.chartQuery?.tableName}
              loading={Boolean(savedQueryColumnsLoading || (schemaLoading && columnOptions.length === 0))}
            />
          ) : null}

          {isSlicer ? (
            /* ---- Slicer-specific fields ---- */
            <>
              <div>
                <PpLabel>{tDash('filter_fields_label')}</PpLabel>
                <div
                  className="pp-field-drop-shell"
                  onDragOver={(event) => {
                    if (!isDashboardFieldDrag(event.dataTransfer)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'copy';
                  }}
                  onDrop={(event) => {
                    const field = getDashboardFieldDragData(event.dataTransfer);
                    if (!field) return;
                    event.preventDefault();
                    setPendingSlicerField(field.columnName);
                    setPendingSlicerFields((current) =>
                      current.includes(field.columnName) ? current : [...current, field.columnName],
                    );
                    applyDroppedField('slicerField', field);
                  }}
                >
                  <ShelfSelect
                    mode="multiple"
                    showSearch
                    value={pendingSlicerFields}
                    onChange={(values) => {
                      const next = Array.isArray(values) ? values.map(String) : [];
                      setPendingSlicerFields(next);
                      setPendingSlicerField(next[0]);
                    }}
                    options={columnOptions}
                    placeholder={
                      !selectedWidget?.dataSourceId
                        ? 'Select a data source first'
                        : schemaLoading
                        ? 'Loading columns...'
                        : 'Select filter field'
                    }
                    loading={schemaLoading}
                    allowClear
                  />
                </div>
              </div>

              <div>
                <PpLabel>{tDash('slicer_type_label')}</PpLabel>
                <ShelfSelect
                  value={pendingSlicerMode}
                  onChange={(val) => setPendingSlicerMode(String(val || 'single'))}
                  options={[
                    { label: 'Dropdown (single)', value: 'single' },
                    { label: 'Dropdown (multi-select)', value: 'multi' },
                    { label: 'Tile / Button list', value: 'tile' },
                    { label: 'Date picker', value: 'date' },
                    { label: 'Date range', value: 'dateRange' },
                    { label: 'Numeric range slider', value: 'numericRange' },
                    { label: 'On / Off toggle', value: 'toggle' },
                  ]}
                />
              </div>
            </>
          ) : sqlEditorOpen && !sqlBound ? (
            /* Query mode before a query exists: the table's shelves would drive the chart, so wait. */
            <p className="pp-query-first-hint text-xs text-muted-foreground">
              {tDash('query_mode_pick_first')}
            </p>
          ) : (
            /* ---- Chart-specific fields ---- */
            <>
              {/* Full field mapping — renders the correct fields for each chart type */}
              <ChartSpecificFields
                chartType={selectedWidget.chartType || pendingChartType || 'bar'}
                chartQuery={selectedWidget.chartQuery || {}}
                selectedWidget={selectedWidget}
                selectedTableColumns={selectedTableColumns || []}
                isLoading={schemaLoading || savedQueryColumnsLoading}
                onUpdateChartQuery={updateChartQuery}
                onFieldDrop={applyDroppedField}
                chartOptions={selectedWidget.chartOptions || {}}
                onUpdateChartOption={(key, val) =>
                  updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), [key]: val })
                }
                mode="mapping"
                fetchDistinctValues={fetchVisualDistinctValues}
                sqlBound={sqlBound}
              />

              {/* All fields of the table, as a drag source for the shelves above. */}
              {hasWidget && (columnOptions.length > 0 || savedQueryColumnsLoading || schemaLoading) ? (
                <AvailableFieldsPanel
                  columns={columnOptions}
                  dataSourceId={selectedWidget?.dataSourceId}
                  tableName={selectedWidget?.chartQuery?.tableName}
                  loading={Boolean(savedQueryColumnsLoading || (schemaLoading && columnOptions.length === 0))}
                />
              ) : null}

              {/* Related tables — progressive disclosure; nudge when model is missing */}
              {!sqlBound && selectedWidget?.dataSourceId ? (
                <Accordion
                  type="single"
                  collapsible
                  className="pp-advanced-collapse mt-2"
                  defaultValue={(selectedWidget.chartQuery?.joins || []).length > 0 ? 'joins' : undefined}
                >
                  <AccordionItem value="joins" className="border-b-0">
                    <AccordionTrigger className="py-2 text-xs font-normal text-muted-foreground hover:no-underline">
                      {tDash('joins_label')}
                    </AccordionTrigger>
                    <AccordionContent>
                      <p className="mb-1 block text-[11px] text-muted-foreground">{tDash('joins_help')}</p>
                      <RelatedJoinsPicker
                        dataSourceId={selectedWidget.dataSourceId}
                        baseTable={selectedWidget.chartQuery?.tableName}
                        joins={selectedWidget.chartQuery?.joins || []}
                        onChange={(joins) => updateChartQuery('joins', joins)}
                        onOpenDataModeling={onOpenDataModeling}
                      />
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              ) : null}
            </>
          )}
          {!isSlicer && !isContentBlock && hasWidget && !(sqlEditorOpen && !sqlBound) ? (
            <ChartSpecificFields
              chartType={selectedWidget.chartType || 'bar'}
              chartQuery={selectedWidget.chartQuery || {}}
              selectedWidget={selectedWidget}
              selectedTableColumns={selectedTableColumns || []}
              onUpdateChartQuery={updateChartQuery}
              chartOptions={selectedWidget.chartOptions || {}}
              mode="sort"
              sqlBound={sqlBound}
            />
          ) : null}
          {/* Description and source are typed on the chart itself (title bar and footnote), where readers
              see them — one place, not also here. */}
        </>
      )}
    </div>
  );

  // ── Format tab ───────────────────────────────────────────────────────────────
  const formatTab = (
    <div className="properties-panel-body">
      {!hasWidget ? (
        <div className="pp-empty-state">{tDash('select_widget_prompt')}</div>
      ) : isSlicer ? (
        <div style={{ color: 'var(--ant-color-text-quaternary)', fontSize: 12, padding: 8 }}>
          {tDash('slicer_format_unavailable')}
        </div>
      ) : isContentBlock ? (
        <ChartSpecificFields
          chartType={selectedWidget.chartType || 'text'}
          chartQuery={selectedWidget.chartQuery || {}}
          selectedWidget={selectedWidget}
          selectedTableColumns={[]}
          onUpdateChartQuery={updateChartQuery}
          chartOptions={selectedWidget.chartOptions || {}}
          onUpdateChartOption={(key, val) =>
            updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), [key]: val })
          }
          onUpdateChartOptions={(updates) =>
            updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), ...updates })
          }
          mode="customize"
        />
      ) : (
        <>
          {/* Format reads top to bottom: preset, style, colors, labels, axes, analytics. */}
          <ChartDesignControls
            chartType={selectedWidget.chartType || 'bar'}
            chartOptions={selectedWidget.chartOptions || {}}
            onUpdateChartOptions={(updates) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), ...updates })
            }
          />
          <ChartSpecificFields
            chartType={selectedWidget.chartType || 'bar'}
            chartQuery={selectedWidget.chartQuery || {}}
            selectedWidget={selectedWidget}
            selectedTableColumns={selectedTableColumns || []}
            isLoading={schemaLoading}
            onUpdateChartQuery={updateChartQuery}
            onFieldDrop={applyDroppedField}
            chartOptions={selectedWidget.chartOptions || {}}
            onUpdateChartOption={(key, val) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), [key]: val })
            }
            onUpdateChartOptions={(updates) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), ...updates })
            }
            mode="customize"
            sqlBound={sqlBound}
            isDesigner={isDesigner}
          />
          <ChartSpecificFields
            chartType={selectedWidget.chartType || 'bar'}
            chartQuery={selectedWidget.chartQuery || {}}
            selectedWidget={selectedWidget}
            selectedTableColumns={selectedTableColumns || []}
            isLoading={schemaLoading}
            onUpdateChartQuery={updateChartQuery}
            onFieldDrop={applyDroppedField}
            chartOptions={selectedWidget.chartOptions || {}}
            onUpdateChartOption={(key, val) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), [key]: val })
            }
            onUpdateChartOptions={(updates) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), ...updates })
            }
            mode="colors"
            sqlBound={sqlBound}
          />
          <ChartOptions
            chartType={selectedWidget.chartType || 'bar'}
            chartOptions={selectedWidget.chartOptions || {}}
            chartQuery={selectedWidget.chartQuery || {}}
            onUpdateChartOption={(key, value) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), [key]: value })
            }
            onUpdateChartOptions={(updates) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), ...updates })
            }
          />
          <ChartTextFields
            chartType={selectedWidget.chartType || 'bar'}
            chartOptions={selectedWidget.chartOptions || {}}
            isDesigner={isDesigner}
            onUpdateChartOptions={(updates) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), ...updates })
            }
          />
          <ChartNotesFields
            chartType={selectedWidget.chartType || 'bar'}
            chartData={(selectedWidget as { chartData?: { x?: unknown[] } }).chartData}
            annotations={(selectedWidget.chartOptions?.annotations as never[]) || []}
            onChange={(next) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), annotations: next })
            }
          />
          <ChartAnalytics
            chartType={selectedWidget.chartType || 'bar'}
            chartOptions={selectedWidget.chartOptions || {}}
            orderedAxis={orderedXAxis}
            onUpdateChartOptions={(updates) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), ...updates })
            }
          />
        </>
      )}
      {hasWidget && !isDesigner ? (
        // Phones stack cards one per row; the author decides what earns a place there.
        <CheckboxField
          label={tDash('hide_on_phones')}
          hint={tDash('hide_on_phones_hint')}
          checked={(selectedWidget.chartOptions as { hideOnMobile?: boolean } | undefined)?.hideOnMobile === true}
          onChange={(v) => updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), hideOnMobile: v || undefined })}
        />
      ) : null}
    </div>
  );

  // ── Filters tab ──────────────────────────────────────────────────────────
  const allFilters = [...globalFiltersConfig, ...pageFiltersConfig];

  const filtersTab = (
    <div className="properties-panel-body">
      {/* Page-level Filters — dashboard studio only */}
      {!isDesigner && (
      <div>
        <PpLabel>{tDash('page_filters_label')}</PpLabel>
        {allFilters.length === 0 ? (
          <div className="pp-filter-empty">
            <div style={{ color: 'var(--ant-color-text-secondary)', fontSize: 12, marginBottom: 8 }}>
              {tDash('page_filters_empty')}
            </div>
            {onOpenManageFilters ? (
              <Button variant="link" size="sm" className="px-0" onClick={onOpenManageFilters}>
                {tDash('page_filters_manage_cta')}
              </Button>
            ) : null}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {allFilters.map((filter) => {
              const active = runtimeFilters.find((rf) => rf.field === filter.field);
              const currentValue = active?.value;
              const valueAsArray: string[] = Array.isArray(currentValue)
                ? (currentValue as string[])
                : currentValue != null
                ? [String(currentValue)]
                : [];
              const fallbackDs =
                filter.dataSourceId ||
                selectedWidget?.dataSourceId ||
                widgets.find((w: any) => w.dataSourceId)?.dataSourceId;
              const fallbackTable =
                filter.tableName ||
                selectedWidget?.chartQuery?.tableName;
              const displayName = filter.name || filter.field;
              return (
                <div key={filter.id || filter.field}>
                  <div className="pp-section-label" style={{ marginTop: 0 }}>
                    {displayName}
                  </div>
                  <PageFilterValueSelect
                    filter={filter}
                    runtimeFilters={runtimeFilters}
                    valueAsArray={valueAsArray}
                    fetchOptions={fetchFilterOptions}
                    fallbackDataSourceId={fallbackDs ? String(fallbackDs) : undefined}
                    fallbackTableName={fallbackTable ? String(fallbackTable) : undefined}
                    onChange={(vals: string[]) => {
                      if (!onRuntimeFiltersChange) return;
                      const others = runtimeFilters.filter((rf) => rf.field !== filter.field);
                      onRuntimeFiltersChange(
                        vals.length > 0
                          ? [...others, { field: filter.field, operator: 'in', value: vals, type: 'simple' as const }]
                          : others,
                      );
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {/* Visual-level Filters — same builders as Analytics; live on this widget only */}
      {hasWidget && !isSlicer && (
        <div>
          <PpLabel>{tDash('visual_filters_label')}</PpLabel>
          <ChartSpecificFields
            chartType={selectedWidget.chartType || 'bar'}
            chartQuery={selectedWidget.chartQuery || {}}
            selectedWidget={selectedWidget}
            selectedTableColumns={selectedTableColumns || []}
            isLoading={schemaLoading}
            onUpdateChartQuery={updateChartQuery}
            onFieldDrop={applyDroppedField}
            chartOptions={selectedWidget.chartOptions || {}}
            onUpdateChartOption={(key, val) =>
              updateWidgetRoot('chartOptions', { ...(selectedWidget.chartOptions || {}), [key]: val })
            }
            mode="filters"
            fetchDistinctValues={fetchVisualDistinctValues}
            sqlBound={sqlBound}
          />
        </div>
      )}
      {hasWidget && !isSlicer && !isContentBlock ? (
        <ChartSpecificFields
          chartType={selectedWidget.chartType || 'bar'}
          chartQuery={selectedWidget.chartQuery || {}}
          selectedWidget={selectedWidget}
          selectedTableColumns={selectedTableColumns || []}
          onUpdateChartQuery={updateChartQuery}
          chartOptions={selectedWidget.chartOptions || {}}
          mode="interact"
          dashboardPages={dashboardPages}
          sqlBound={sqlBound}
        />
      ) : null}
    </div>
  );

  // ── (Sort lives in Build, click behaviour in Filters) ─────────────────────────

  // Text typed on the card or in the toolbar (description, source), axis titles and notes clicked on the chart all
  // save through this, so it stays mounted while the panel is folded away: it shows nothing until something is edited.
  const inlineEditor = hasWidget ? (
    <ChartInlineEditor
      widgetId={selectedWidgetId}
      chartType={selectedWidget?.chartType}
      chartData={(selectedWidget as { chartData?: { x?: unknown[] } })?.chartData}
      chartOptions={selectedWidget?.chartOptions || {}}
      onPatch={(patch) =>
        updateWidgetRoot('chartOptions', { ...(selectedWidget?.chartOptions || {}), ...patch })
      }
    />
  ) : null;

  if (isCollapsed && onExpand) {
    return (
      <>
        {inlineEditor}
        <CollapsedRail side="right" label={tDash('properties_heading')} icon={<SlidersHorizontal className="size-4" />} onExpand={onExpand} className="properties-panel-rail" />
      </>
    );
  }

  return (
    <AicserUi>
    <aside
      className={`properties-panel${isCollapsed ? ' collapsed' : ''}`}
      aria-label={isCollapsed ? undefined : 'Widget properties'}
      aria-hidden={isCollapsed}
    >
      {isCollapsed ? inlineEditor : null}
      {!isCollapsed ? (
        <>
          {inlineEditor}
          <div className="properties-panel-header">
            <span className="properties-panel-header-label">{tDash('properties_heading')}</span>
            {onCollapse ? <PanelToggle side="right" collapsed={false} onToggle={onCollapse} label={tDash('properties_heading')} /> : null}
          </div>
          <Tabs defaultValue="build" className="properties-panel-tabs">
            <TabsList>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span><TabsTrigger value="build">{tDash('tab_build')}</TabsTrigger></span>
                </TooltipTrigger>
                <TooltipContent>{tDash('tab_build_tip')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span><TabsTrigger value="format">{tDash('tab_format')}</TabsTrigger></span>
                </TooltipTrigger>
                <TooltipContent>{tDash('tab_format_tip')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span><TabsTrigger value="filters">{tDash('tab_filters')}</TabsTrigger></span>
                </TooltipTrigger>
                <TooltipContent>{tDash('tab_filters_tip')}</TooltipContent>
              </Tooltip>
            </TabsList>
            <TabsContent value="build">{buildTab}</TabsContent>
            <TabsContent value="format">{formatTab}</TabsContent>
            <TabsContent value="filters">{filtersTab}</TabsContent>
          </Tabs>
          <div className="properties-panel-footer">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  className="w-full"
                  size="sm"
                  disabled={!hasWidget || applyLoading}
                  onClick={handleApply}
                >
                  {applyLoading ? <Spinner className="size-3" /> : <RefreshCw />}
                  {tDash('refresh_chart')}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{tDash('reload_data_tip')}</TooltipContent>
            </Tooltip>
            {/* The chart library deletes from its toolbar's ⋯ menu; a board removes a widget here. */}
            {hasWidget && !isDesigner && (
              <Button
                variant="link"
                size="sm"
                className="w-full text-muted-foreground hover:text-destructive"
                onClick={() => {
                  const widgetTitle = selectedWidget?.title || tDash(deleteLabelKey);
                  dialog.confirm({
                    title: tDash('delete_widget_confirm_title'),
                    content: tDash('delete_widget_confirm_body', { title: widgetTitle }),
                    okButtonProps: { danger: true },
                    okText: tDash(deleteLabelKey),
                    onOk: () => removeWidget(selectedWidgetId!),
                  });
                }}
              >
                {tDash(deleteLabelKey)}
              </Button>
            )}
          </div>
        </>
      ) : null}
    </aside>
    </AicserUi>
  );
};
