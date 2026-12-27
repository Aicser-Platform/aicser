'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Info, Plus, Trash2, Zap } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { MultiSelect } from '@/components/aicser-ui/multi-select';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { DashboardFilter, DashboardParameter } from '@/types/dashboard';
import { parameterProblems } from '../utils/dashboardParameters';
import { ParameterEditorForm } from './ParameterEditorForm';
import type { WidgetInstance } from '../stores/dashboardStoreTypes';
import { newId } from '@/utils/id';
import { FilterDefaultValueEditor } from './FilterDefaultValueEditor';
import { FilterFieldConflictsAlert } from './FilterFieldConflictsAlert';
import { FilterColumnSelect } from './FilterColumnSelect';
import { FilterTableSelect } from './FilterTableSelect';
import { detectFilterFieldConflicts } from '../utils/filterConflicts';
import { buildSmartFilterDraft } from '../utils/filterInference';
import {
  countWidgetsUsingField,
  inferPrimaryDataSourceId,
  widgetIdsUsingField,
} from '../utils/filterFieldUsage';
import { chartService } from '../services/chartService';
import './AddDashboardDrawer.css';

export type DataSourceSchema = {
  id: string | number;
  schema?: { tables?: Array<{ name?: string; columns?: Array<{ name?: string; type?: string } | string> }> };
};

type FilterEditorFormProps = {
  filters: DashboardFilter[];
  dataSourceOptions: { value: string; label: string }[];
  tableOptionsBySource?: Record<string, { value: string; label: string }[]>;
  widgetScopeOptions?: { value: string; label: string }[];
  dataSources?: DataSourceSchema[];
  dashboardId?: string;
  defaultIsGlobal?: boolean;
  widgets?: WidgetInstance[];
  /** Say what each incomplete filter needs (after trying to save). */
  showProblems?: boolean;
  onChange: (filters: DashboardFilter[]) => void;
};

/** What a filter still needs before it can be saved. */
export function filterProblem(f: DashboardFilter): 'source' | 'field' | null {
  if (['dropdown', 'checkbox', 'slider'].includes(f.type) && !f.dataSourceId) return 'source';
  return f.field?.trim() ? null : 'field';
}

function FilterEditorForm({
  filters,
  dataSourceOptions,
  tableOptionsBySource = {},
  widgetScopeOptions = [],
  dataSources = [],
  dashboardId,
  defaultIsGlobal = true,
  widgets = [],
  showProblems = false,
  onChange,
}: FilterEditorFormProps) {
  const t = useTranslations('dashboards');
  const [detectingIdx, setDetectingIdx] = useState<number | null>(null);
  // Range, default, scope and width stay folded until asked for (or already set).
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const hasExtras = (f: DashboardFilter) =>
    f.defaultValue != null || Boolean(f.affects?.length) || Boolean(f.displayWidth) || f.numericMin != null || f.numericMax != null;
  const toggleExtras = (key: string) =>
    setUnfolded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const addFilter = () => {
    const primaryDs = inferPrimaryDataSourceId(widgets);
    onChange([
      ...filters,
      {
        id: newId(),
        name: t('new_filter_default'),
        type: 'dropdown',
        field: '',
        isGlobal: defaultIsGlobal,
        ...(primaryDs ? { dataSourceId: primaryDs } : dataSourceOptions[0]?.value ? { dataSourceId: dataSourceOptions[0].value } : {}),
      },
    ]);
  };

  const updateAt = (idx: number, patch: Partial<DashboardFilter>) => {
    onChange(filters.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const updateField = (idx: number, field: string, tableName?: string, columnType?: string) => {
    const current = filters[idx];
    if (!field) {
      updateAt(idx, { field: '', tableName: undefined });
      return;
    }
    const resolvedTable =
      tableName ||
      current.tableName ||
      (() => {
        if (!field || !current.dataSourceId) return undefined;
        const ds = dataSources.find((d) => String(d.id) === String(current.dataSourceId));
        const tables = ds?.schema?.tables || [];
        for (const tbl of tables) {
          const cols = tbl.columns || [];
          const has = cols.some((col) => {
            const name = typeof col === 'string' ? col : col?.name;
            return name === field;
          });
          if (has) return tbl.name || 'data';
        }
        return undefined;
      })();
    const usage = widgetIdsUsingField(widgets, field);
    const draft = buildSmartFilterDraft({
      field,
      columnType,
      dataSourceId: current.dataSourceId || inferPrimaryDataSourceId(widgets),
      tableName: resolvedTable,
      widgetIdsUsingField: usage,
    });
    updateAt(idx, {
      ...draft,
      id: current.id,
      isGlobal: current.isGlobal ?? defaultIsGlobal,
      name:
        !current.name || current.name === t('new_filter_default')
          ? draft.name
          : current.name,
    });
  };

  const moveFilter = (idx: number, dir: -1 | 1) => {
    const next = idx + dir;
    if (next < 0 || next >= filters.length) return;
    const copy = [...filters];
    const [item] = copy.splice(idx, 1);
    copy.splice(next, 0, item);
    onChange(copy);
  };

  const updateDataSource = (idx: number, dataSourceId: string) => {
    updateAt(idx, { dataSourceId, tableName: undefined, field: '' });
  };

  const removeAt = (idx: number) => onChange(filters.filter((_, i) => i !== idx));

  const detectSliderBounds = async (idx: number) => {
    const f = filters[idx];
    if (!dashboardId || !f.field || !f.dataSourceId) return;
    setDetectingIdx(idx);
    try {
      const stats = await chartService.getFilterFieldStats(dashboardId, f.field, f.dataSourceId, {
        tableName: f.tableName,
      });
      if (typeof stats.min === 'number' && typeof stats.max === 'number') {
        const min = stats.min === stats.max ? stats.min - 1 : stats.min;
        const max = stats.min === stats.max ? stats.max + 1 : stats.max;
        updateAt(idx, { numericMin: min, numericMax: max });
      }
    } finally {
      setDetectingIdx(null);
    }
  };

  const filterTypeOptions = [
    { value: 'dropdown', label: t('filter_type_dropdown') },
    { value: 'checkbox', label: t('filter_type_checkbox') },
    { value: 'date', label: t('filter_type_single_date') },
    { value: 'dateRange', label: t('filter_type_date') },
    { value: 'slider', label: t('filter_type_slider') },
    { value: 'search', label: t('filter_type_search') },
  ];

  return (
    <div className="flex w-full flex-col gap-3">
      {filters.map((f, idx) => {
        const usageCount = f.field ? countWidgetsUsingField(widgets, f.field) : 0;
        const problem = filterProblem(f);
        const problemText = problem === 'source' ? t('filter_requires_source') : problem === 'field' ? t('filter_requires_column') : null;
        const key = f.id || String(idx);
        const extrasOpen = unfolded.has(key) !== hasExtras(f);
        return (
          <section key={f.id || idx} className="flex flex-col gap-3 rounded-lg border bg-card p-3" aria-label={f.name}>
            <div className="flex items-center gap-2">
              <Input
                placeholder={t('filter_display_name_placeholder')}
                aria-label={t('filter_display_name_placeholder')}
                value={f.name}
                onChange={(e) => updateAt(idx, { name: e.target.value })}
                className="min-w-0 flex-1 font-medium"
              />
              {usageCount > 0 ? (
                <Badge variant="secondary" className="hidden shrink-0 sm:inline-flex">{t('filter_field_usage', { count: usageCount })}</Badge>
              ) : f.field ? (
                <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">{t('filter_field_unused')}</Badge>
              ) : null}
              {filters.length > 1 ? (
                <>
                  <Button variant="ghost" size="icon-sm" disabled={idx === 0} aria-label={t('filter_move_up')} onClick={() => moveFilter(idx, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button variant="ghost" size="icon-sm" disabled={idx === filters.length - 1} aria-label={t('filter_move_down')} onClick={() => moveFilter(idx, 1)}>
                    <ArrowDown />
                  </Button>
                </>
              ) : null}
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={`${t('remove')}: ${f.name}`} title={t('remove')} onClick={() => removeAt(idx)}>
                <Trash2 />
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {dataSourceOptions.length > 1 || (dataSourceOptions.length === 1 && !f.dataSourceId) ? (
                <Labelled label={t('data_source')}>
                  <NativeSelect
                    aria-label={t('data_source')}
                    className="w-full"
                    value={f.dataSourceId ?? ''}
                    onChange={(e) => updateDataSource(idx, e.target.value)}
                  >
                    <NativeSelectOption value="">{t('data_source')}</NativeSelectOption>
                    {dataSourceOptions.map((o) => (
                      <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Labelled>
              ) : null}
              <FilterTableSelect
                label={t('table')}
                dataSourceId={f.dataSourceId}
                value={f.tableName}
                onChange={(v) => updateAt(idx, { tableName: v, field: '' })}
              />
              <Labelled label={t('filter_field_placeholder')}>
                <FilterColumnSelect
                  dataSourceId={f.dataSourceId}
                  tableName={f.tableName}
                  value={f.field}
                  onChange={(field, tbl, columnType) => updateField(idx, field, tbl, columnType)}
                />
              </Labelled>
              <Labelled label={t('filter_control_label')}>
                <NativeSelect
                  aria-label={t('filter_control_label')}
                  className="w-full"
                  value={f.type}
                  onChange={(e) => updateAt(idx, { type: e.target.value as DashboardFilter['type'], defaultValue: undefined })}
                >
                  {filterTypeOptions.map((o) => (
                    <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </Labelled>
            </div>
            <Button
              variant="link"
              size="sm"
              className="self-start px-0 text-muted-foreground"
              aria-expanded={extrasOpen}
              onClick={() => toggleExtras(key)}
            >
              {extrasOpen ? t('filter_fewer_options') : t('filter_more_options')}
              <ChevronDown className={extrasOpen ? 'rotate-180 transition-transform' : 'transition-transform'} aria-hidden />
            </Button>
            {extrasOpen ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {f.type === 'slider' ? (
                <Labelled label={t('filter_range_label')}>
                  <div className="flex items-center gap-1">
                    <NumberInput className="min-w-0 flex-1" aria-label={t('filter_slider_min')} placeholder={t('filter_slider_min')} value={f.numericMin ?? null} onChange={(v) => updateAt(idx, { numericMin: v ?? undefined })} />
                    <NumberInput className="min-w-0 flex-1" aria-label={t('filter_slider_max')} placeholder={t('filter_slider_max')} value={f.numericMax ?? null} onChange={(v) => updateAt(idx, { numericMax: v ?? undefined })} />
                    {dashboardId && f.field && f.dataSourceId ? (
                      <Button variant="outline" size="icon-sm" disabled={detectingIdx === idx} aria-label={t('filter_detect_bounds')} title={t('filter_detect_bounds')} onClick={() => void detectSliderBounds(idx)}>
                        {detectingIdx === idx ? <Spinner /> : <Zap />}
                      </Button>
                    ) : null}
                  </div>
                </Labelled>
              ) : null}
              <Labelled label={t('filter_default_label')}>
                <FilterDefaultValueEditor filter={f} onChange={(defaultValue) => updateAt(idx, { defaultValue })} />
              </Labelled>
              {widgetScopeOptions.length > 0 ? (
                <Labelled label={t('filter_applies_to')}>
                  <MultiSelect
                    aria-label={t('filter_applies_to')}
                    value={f.affects ?? []}
                    onChange={(vals) => updateAt(idx, { affects: vals.length ? vals : undefined })}
                    options={widgetScopeOptions}
                    placeholder={t('filter_scope_placeholder')}
                    summary={(count) => t('filter_scope_some', { count })}
                    searchPlaceholder={t('filter_search_placeholder')}
                    emptyText={t('filter_scope_none_match')}
                  />
                </Labelled>
              ) : null}
              <Labelled label={t('filter_width_placeholder')}>
                <NativeSelect
                  aria-label={t('filter_width_placeholder')}
                  className="w-full"
                  value={f.displayWidth ?? ''}
                  onChange={(e) => updateAt(idx, { displayWidth: (e.target.value || undefined) as DashboardFilter['displayWidth'] })}
                >
                  <NativeSelectOption value="">{t('filter_width_auto')}</NativeSelectOption>
                  <NativeSelectOption value="sm">{t('filter_width_sm')}</NativeSelectOption>
                  <NativeSelectOption value="md">{t('filter_width_md')}</NativeSelectOption>
                  <NativeSelectOption value="lg">{t('filter_width_lg')}</NativeSelectOption>
                </NativeSelect>
              </Labelled>
            </div>
            ) : null}
            {showProblems && problemText ? <p className="m-0 text-xs text-destructive" role="alert">{problemText}</p> : null}
          </section>
        );
      })}
      {filters.length === 0 && (
        <p className="m-0 text-sm text-muted-foreground">{t('filter_editor_empty')}</p>
      )}
      <Button variant="outline" className="w-full border-dashed" onClick={addFilter}>
        <Plus />
        {t('add_filter')}
      </Button>
    </div>
  );
}

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

type DashboardFiltersManageModalProps = {
  open: boolean;
  onClose: () => void;
  globalFilters: DashboardFilter[];
  pageFilters: DashboardFilter[];
  onSaveGlobal: (filters: DashboardFilter[]) => Promise<void>;
  onSavePage?: (filters: DashboardFilter[]) => Promise<void>;
  canEditPageFilters: boolean;
  dataSourceOptions: { value: string; label: string }[];
  tableOptionsBySource?: Record<string, { value: string; label: string }[]>;
  widgetScopeOptions?: { value: string; label: string }[];
  dataSources?: DataSourceSchema[];
  dashboardId?: string;
  widgets?: WidgetInstance[];
  initialTab?: ManageTab;
  /** The dashboard's parameters (a tab of their own when they can be saved). */
  parameters?: DashboardParameter[];
  onSaveParameters?: (parameters: DashboardParameter[]) => Promise<void>;
};

type ManageTab = 'global' | 'page' | 'parameters';

export function DashboardFiltersManageModal({
  open,
  onClose,
  globalFilters,
  pageFilters,
  onSaveGlobal,
  onSavePage,
  canEditPageFilters,
  dataSourceOptions,
  tableOptionsBySource = {},
  widgetScopeOptions = [],
  dataSources = [],
  dashboardId,
  widgets = [],
  initialTab = 'global',
  parameters = [],
  onSaveParameters,
}: DashboardFiltersManageModalProps) {
  const t = useTranslations('dashboards');
  const tCommon = useTranslations('common');
  const [tab, setTab] = useState<ManageTab>(initialTab);
  const [parameterDraft, setParameterDraft] = useState<DashboardParameter[]>(parameters);
  const [globalDraft, setGlobalDraft] = useState<DashboardFilter[]>(globalFilters);
  const [pageDraft, setPageDraft] = useState<DashboardFilter[]>(pageFilters);
  const [saving, setSaving] = useState(false);
  const [showProblems, setShowProblems] = useState(false);

  const draftConflicts = useMemo(
    () => detectFilterFieldConflicts(globalDraft, pageDraft, widgets),
    [globalDraft, pageDraft, widgets],
  );

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setShowProblems(false);
    setGlobalDraft(globalFilters.length ? [...globalFilters] : []);
    setPageDraft(pageFilters.length ? [...pageFilters] : []);
    setParameterDraft(parameters.map((p) => ({ ...p })));
  }, [open, initialTab, globalFilters, pageFilters, parameters]);

  const draftParameterProblems = useMemo(() => parameterProblems(parameterDraft), [parameterDraft]);

  const handleSave = async () => {
    // Both tabs are saved: switching between them never loses what was set up in the other.
    const pageTab = canEditPageFilters && Boolean(onSavePage);
    const unfinished: ManageTab | null = globalDraft.some(filterProblem)
      ? 'global'
      : pageTab && pageDraft.some(filterProblem)
        ? 'page'
        : onSaveParameters && draftParameterProblems.length
          ? 'parameters'
          : null;
    if (unfinished) {
      setShowProblems(true);
      setTab(unfinished);
      return;
    }
    setSaving(true);
    try {
      const changed = (a: DashboardFilter[], b: DashboardFilter[]) => JSON.stringify(a) !== JSON.stringify(b);
      if (changed(globalDraft, globalFilters)) await onSaveGlobal(globalDraft);
      if (pageTab && onSavePage && changed(pageDraft, pageFilters)) await onSavePage(pageDraft);
      if (onSaveParameters && JSON.stringify(parameterDraft) !== JSON.stringify(parameters)) {
        await onSaveParameters(parameterDraft);
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const formProps = {
    dataSourceOptions,
    tableOptionsBySource,
    widgetScopeOptions,
    dataSources,
    dashboardId,
    showProblems,
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-[920px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1.5">
            {t('manage_filters')}
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="rounded-full text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50" aria-label={t('filter_manage_help_title')}>
                  <Info className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs font-normal">{t('filter_manage_help_body')}</TooltipContent>
            </Tooltip>
          </DialogTitle>
        </DialogHeader>
        <AicserUi>
          <div className="max-h-[70vh] overflow-y-auto">
            {draftConflicts.length > 0 ? (
              <FilterFieldConflictsAlert conflicts={draftConflicts} />
            ) : null}
            {(canEditPageFilters && onSavePage) || onSaveParameters ? (
              <Tabs value={tab} onValueChange={(key) => setTab(key as ManageTab)}>
                <TabsList>
                  <TabsTrigger value="global">{t('global_filters_tab')}</TabsTrigger>
                  {canEditPageFilters && onSavePage ? (
                    <TabsTrigger value="page">{t('page_filters_tab')}</TabsTrigger>
                  ) : null}
                  {onSaveParameters ? <TabsTrigger value="parameters">{t('parameters_tab')}</TabsTrigger> : null}
                </TabsList>
                <TabsContent value="global">
                  <FilterEditorForm filters={globalDraft} onChange={setGlobalDraft} defaultIsGlobal widgets={widgets} {...formProps} />
                </TabsContent>
                {canEditPageFilters && onSavePage ? (
                  <TabsContent value="page">
                    <FilterEditorForm
                      filters={pageDraft}
                      onChange={setPageDraft}
                      defaultIsGlobal={false}
                      widgets={widgets}
                      {...formProps}
                    />
                  </TabsContent>
                ) : null}
                {onSaveParameters ? (
                  <TabsContent value="parameters">
                    <ParameterEditorForm
                      parameters={parameterDraft}
                      onChange={setParameterDraft}
                      dataSourceOptions={dataSourceOptions}
                      problems={showProblems ? draftParameterProblems : []}
                    />
                  </TabsContent>
                ) : null}
              </Tabs>
            ) : (
              <FilterEditorForm filters={globalDraft} onChange={setGlobalDraft} defaultIsGlobal widgets={widgets} {...formProps} />
            )}
          </div>
        </AicserUi>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{tCommon('cancel')}</Button>
          <Button disabled={saving} onClick={() => void handleSave()}>
            {saving ? <Spinner /> : null}
            {tCommon('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default DashboardFiltersManageModal;
