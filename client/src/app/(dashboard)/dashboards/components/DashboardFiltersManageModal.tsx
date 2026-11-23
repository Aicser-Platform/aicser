'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Zap } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import type { DashboardFilter } from '@/types/dashboard';
import type { WidgetInstance } from '../stores/dashboardStoreTypes';
import shortid from 'shortid';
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
  onChange: (filters: DashboardFilter[]) => void;
};

function FilterEditorForm({
  filters,
  dataSourceOptions,
  tableOptionsBySource = {},
  widgetScopeOptions = [],
  dataSources = [],
  dashboardId,
  defaultIsGlobal = true,
  widgets = [],
  onChange,
}: FilterEditorFormProps) {
  const t = useTranslations('dashboards');
  const [detectingIdx, setDetectingIdx] = useState<number | null>(null);

  const addFilter = () => {
    const primaryDs = inferPrimaryDataSourceId(widgets);
    onChange([
      ...filters,
      {
        id: shortid.generate(),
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
      <Alert variant="info" title={t('filter_manage_help_title')}>{t('filter_manage_help_body')}</Alert>
      {filters.map((f, idx) => {
        const needsDataSource = ['dropdown', 'checkbox', 'slider'].includes(f.type);
        const usageCount = f.field ? countWidgetsUsingField(widgets, f.field) : 0;
        return (
          <div key={f.id || idx} className="filter-editor-row filter-editor-smart-row">
            <div className="flex w-full flex-wrap items-start gap-2">
              {dataSourceOptions.length > 0 && (
                <NativeSelect
                  aria-label={t('data_source')}
                  className="w-[150px]"
                  value={f.dataSourceId ?? ''}
                  onChange={(e) => updateDataSource(idx, e.target.value)}
                >
                  <NativeSelectOption value="">{t('data_source')}</NativeSelectOption>
                  {dataSourceOptions.map((o) => (
                    <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              <FilterTableSelect
                dataSourceId={f.dataSourceId}
                value={f.tableName}
                onChange={(v) => updateAt(idx, { tableName: v, field: '' })}
              />
              <FilterColumnSelect
                dataSourceId={f.dataSourceId}
                tableName={f.tableName}
                value={f.field}
                onChange={(field, tbl, columnType) => updateField(idx, field, tbl, columnType)}
              />
              {usageCount > 0 ? (
                <Badge className="filter-editor-usage-tag">
                  {t('filter_field_usage', { count: usageCount })}
                </Badge>
              ) : f.field ? (
                <Badge variant="outline" className="filter-editor-usage-tag">{t('filter_field_unused')}</Badge>
              ) : null}
              <NativeSelect
                aria-label={t('filter_type_dropdown')}
                className="w-[130px]"
                value={f.type}
                onChange={(e) => updateAt(idx, { type: e.target.value as DashboardFilter['type'], defaultValue: undefined })}
              >
                {filterTypeOptions.map((o) => (
                  <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                ))}
              </NativeSelect>
              <Input
                placeholder={t('filter_display_name_placeholder')}
                aria-label={t('filter_display_name_placeholder')}
                value={f.name}
                onChange={(e) => updateAt(idx, { name: e.target.value })}
                className="w-[130px]"
              />
              <NativeSelect
                aria-label={t('filter_width_placeholder')}
                className="w-[100px]"
                value={f.displayWidth ?? ''}
                onChange={(e) => updateAt(idx, { displayWidth: (e.target.value || undefined) as DashboardFilter['displayWidth'] })}
              >
                <NativeSelectOption value="">{t('filter_width_placeholder')}</NativeSelectOption>
                <NativeSelectOption value="sm">{t('filter_width_sm')}</NativeSelectOption>
                <NativeSelectOption value="md">{t('filter_width_md')}</NativeSelectOption>
                <NativeSelectOption value="lg">{t('filter_width_lg')}</NativeSelectOption>
              </NativeSelect>
              <FilterDefaultValueEditor filter={f} onChange={(defaultValue) => updateAt(idx, { defaultValue })} />
              {f.type === 'slider' && (
                <>
                  <NumberInput
                    className="w-[88px]"
                    aria-label={t('filter_slider_min')}
                    value={f.numericMin ?? null}
                    onChange={(v) => updateAt(idx, { numericMin: v ?? undefined })}
                  />
                  <NumberInput
                    className="w-[88px]"
                    aria-label={t('filter_slider_max')}
                    value={f.numericMax ?? null}
                    onChange={(v) => updateAt(idx, { numericMax: v ?? undefined })}
                  />
                  {dashboardId && f.field && f.dataSourceId ? (
                    <Button
                      size="sm"
                      disabled={detectingIdx === idx}
                      onClick={() => void detectSliderBounds(idx)}
                    >
                      {detectingIdx === idx ? <Spinner /> : <Zap />}
                      {t('filter_detect_bounds')}
                    </Button>
                  ) : null}
                </>
              )}
              {widgetScopeOptions.length > 0 && (
                <NativeSelect
                  aria-label={t('filter_scope_placeholder')}
                  className="max-w-[200px] min-w-[140px]"
                  multiple
                  value={f.affects ?? []}
                  onChange={(e) => {
                    const vals = Array.from(e.target.selectedOptions).map((o) => o.value);
                    updateAt(idx, { affects: vals.length ? vals : undefined });
                  }}
                >
                  {widgetScopeOptions.map((o) => (
                    <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              {needsDataSource && !f.dataSourceId ? (
                <span className="text-[11px] text-amber-700">
                  {t('filter_requires_source')}
                </span>
              ) : null}
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={idx === 0}
                aria-label={t('filter_move_up')}
                onClick={() => moveFilter(idx, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={idx === filters.length - 1}
                aria-label={t('filter_move_down')}
                onClick={() => moveFilter(idx, 1)}
              >
                <ArrowDown />
              </Button>
              <Button variant="ghost" className="text-destructive" onClick={() => removeAt(idx)}>
                {t('remove')}
              </Button>
            </div>
          </div>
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
  initialTab?: 'global' | 'page';
};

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
}: DashboardFiltersManageModalProps) {
  const t = useTranslations('dashboards');
  const tCommon = useTranslations('common');
  const [tab, setTab] = useState<'global' | 'page'>(initialTab);
  const [globalDraft, setGlobalDraft] = useState<DashboardFilter[]>(globalFilters);
  const [pageDraft, setPageDraft] = useState<DashboardFilter[]>(pageFilters);
  const [saving, setSaving] = useState(false);

  const draftConflicts = useMemo(
    () => detectFilterFieldConflicts(globalDraft, pageDraft, widgets),
    [globalDraft, pageDraft, widgets],
  );

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setGlobalDraft(globalFilters.length ? [...globalFilters] : []);
    setPageDraft(pageFilters.length ? [...pageFilters] : []);
  }, [open, initialTab, globalFilters, pageFilters]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const sanitize = (draft: DashboardFilter[]) =>
        draft.filter((f) => {
          if (!f.field?.trim()) return false;
          if (['dropdown', 'checkbox', 'slider'].includes(f.type) && !f.dataSourceId) return false;
          return true;
        });
      if (tab === 'global') {
        await onSaveGlobal(sanitize(globalDraft));
      } else if (onSavePage) {
        await onSavePage(sanitize(pageDraft));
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
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-[920px]">
        <DialogHeader>
          <DialogTitle>{t('manage_filters')}</DialogTitle>
        </DialogHeader>
        <AicserUi>
          <div className="max-h-[70vh] overflow-y-auto">
            {draftConflicts.length > 0 ? (
              <FilterFieldConflictsAlert conflicts={draftConflicts} />
            ) : null}
            {canEditPageFilters && onSavePage ? (
              <Tabs value={tab} onValueChange={(key) => setTab(key as 'global' | 'page')}>
                <TabsList>
                  <TabsTrigger value="global">{t('global_filters_tab')}</TabsTrigger>
                  <TabsTrigger value="page">{t('page_filters_tab')}</TabsTrigger>
                </TabsList>
                <TabsContent value="global">
                  <FilterEditorForm filters={globalDraft} onChange={setGlobalDraft} defaultIsGlobal widgets={widgets} {...formProps} />
                </TabsContent>
                <TabsContent value="page">
                  <FilterEditorForm
                    filters={pageDraft}
                    onChange={setPageDraft}
                    defaultIsGlobal={false}
                    widgets={widgets}
                    {...formProps}
                  />
                </TabsContent>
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
