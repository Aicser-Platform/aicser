'use client';

import { clearFiltersWithUndo } from '../utils/undoableFilterClear';
import React, { useEffect, useMemo, useState } from 'react';
import { Eraser, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { DashboardFilter } from '@/types/dashboard';
import { resolveDatePresets } from '../utils/dateFilterPresets';
import { type RuntimeFilter } from '../utils/filterOperators';
import {
  FilterDateRangeField,
  FilterSingleDateField,
  FilterNumericRangeField,
  FilterSelectField,
  FilterSearchField,
} from './filterFields';
import { useFilterOptionsLoader } from '../hooks/useFilterOptionsLoader';

export type FilterBarLayout = 'panel' | 'toolbar';

type FilterRowProps = {
  filter: DashboardFilter;
  runtimeFilters: RuntimeFilter[];
  layout: FilterBarLayout;
  fetchOptions?: Props['fetchOptions'];
  fetchFieldStats?: Props['fetchFieldStats'];
  onChange: (filters: RuntimeFilter[]) => void;
  searchDraft: string;
  onSearchDraft: (field: string, value: string) => void;
};

function ReportFilterRow({
  filter,
  runtimeFilters,
  layout,
  fetchOptions,
  fetchFieldStats,
  onChange,
  searchDraft,
  onSearchDraft,
}: FilterRowProps) {
  const t = useTranslations('dashboards');
  const datePresets = useMemo(() => resolveDatePresets(t), [t]);
  const label = filter.name?.trim() || filter.field;
  const needsOptions = filter.type === 'dropdown' || filter.type === 'checkbox';
  const { options, loading, failed, reload } = useFilterOptionsLoader(
    filter.field,
    filter.dataSourceId,
    needsOptions ? fetchOptions : undefined,
    runtimeFilters,
    { tableName: filter.tableName, id: filter.id, staticOptions: filter.options, enabled: needsOptions },
  );
  const [fieldStats, setFieldStats] = useState<{ min?: unknown; max?: unknown }>({});

  // A slider without set bounds runs over the column's own range (read once, so it doesn't move as other filters change).
  const sliderNeedsBounds = filter.type === 'slider' && (filter.numericMin == null || filter.numericMax == null);
  const wantsStats = (layout === 'toolbar' && filter.type === 'dateRange') || sliderNeedsBounds;
  const statsFilters = sliderNeedsBounds ? undefined : runtimeFilters;
  useEffect(() => {
    if (!wantsStats || !fetchFieldStats || !filter.field || !filter.dataSourceId) {
      setFieldStats({});
      return;
    }
    let cancelled = false;
    fetchFieldStats(filter.field, filter.dataSourceId, {
      tableName: filter.tableName,
      runtimeFilters: statsFilters ?? [],
      excludeField: filter.field,
    })
      .then((stats) => {
        if (!cancelled) setFieldStats(stats || {});
      })
      .catch(() => {
        if (!cancelled) setFieldStats({});
      });
    return () => {
      cancelled = true;
    };
  }, [fetchFieldStats, filter.dataSourceId, filter.field, filter.tableName, wantsStats, statsFilters]);

  const removeField = (field: string) => runtimeFilters.filter((f) => f.field !== field);

  if (filter.type === 'dateRange') {
    return (
      <FilterDateRangeField
        label={label}
        field={filter.field}
        runtimeFilters={runtimeFilters}
        presets={datePresets}
        presentation={layout === 'toolbar' ? 'range' : 'presets'}
        displayRange={layout === 'toolbar' ? [fieldStats.min, fieldStats.max] : undefined}
        onChange={(from, to) => {
          const next = removeField(filter.field);
          if (from) next.push({ field: filter.field, operator: '>=', value: from, type: 'date' });
          if (to) next.push({ field: filter.field, operator: '<=', value: to, type: 'date' });
          onChange(next);
        }}
      />
    );
  }

  if (filter.type === 'date') {
    return (
      <FilterSingleDateField
        label={label}
        field={filter.field}
        runtimeFilters={runtimeFilters}
        placeholder={t('filter_pick_date')}
        onChange={(value) => {
          const next = removeField(filter.field);
          if (value) {
            next.push({ field: filter.field, operator: '>=', value, type: 'date' });
            next.push({ field: filter.field, operator: '<=', value, type: 'date' });
          }
          onChange(next);
        }}
      />
    );
  }

  if (filter.type === 'slider') {
    const statMin = typeof fieldStats.min === 'number' ? fieldStats.min : undefined;
    const statMax = typeof fieldStats.max === 'number' ? fieldStats.max : undefined;
    const boundsMin = filter.numericMin ?? statMin ?? 0;
    const boundsMax = filter.numericMax ?? (statMax !== undefined && statMax > boundsMin ? statMax : boundsMin + 100);
    return (
      <FilterNumericRangeField
        label={label}
        field={filter.field}
        runtimeFilters={runtimeFilters}
        min={boundsMin}
        max={boundsMax}
        onChange={(range) => {
          const next = removeField(filter.field);
          const [lo, hi] = range;
          if (lo > boundsMin) next.push({ field: filter.field, operator: '>=', value: lo, type: 'simple' });
          if (hi < boundsMax) next.push({ field: filter.field, operator: '<=', value: hi, type: 'simple' });
          onChange(next);
        }}
      />
    );
  }

  if (filter.type === 'checkbox') {
    const currentIn = runtimeFilters.find((f) => f.field === filter.field && f.operator === 'in');
    const multiVal = Array.isArray(currentIn?.value)
      ? (currentIn!.value as string[])
      : currentIn?.value
        ? String(currentIn.value).split(',').map((s) => s.trim())
        : [];
    return (
      <FilterSelectField
        label={label}
        mode="multi"
        maxTagCount={layout === 'panel' ? 4 : 2}
        placeholder={layout === 'toolbar' ? t('filter_all_value') : t('filter_select_value')}
        options={options}
        loading={loading}
        emptyLabel={failed ? t('filter_options_failed') : t('filter_options_empty')}
        failed={failed}
        retryLabel={t('retry')}
        onRetry={() => void reload()}
        showSearch={layout !== 'toolbar'}
        value={multiVal}
        onChange={(vals) => {
          const next = removeField(filter.field);
          const arr = Array.isArray(vals) ? vals : [];
          if (arr.length) next.push({ field: filter.field, operator: 'in', value: arr, type: 'simple' });
          onChange(next);
        }}
      />
    );
  }

  if (filter.type === 'dropdown') {
    const current = runtimeFilters.find((f) => f.field === filter.field && f.operator === '=');
    return (
      <FilterSelectField
        label={label}
        placeholder={layout === 'toolbar' ? t('filter_all_value') : t('filter_select_value')}
        options={options}
        loading={loading}
        emptyLabel={failed ? t('filter_options_failed') : t('filter_options_empty')}
        failed={failed}
        retryLabel={t('retry')}
        onRetry={() => void reload()}
        showSearch={layout !== 'toolbar'}
        emptyOptionLabel={layout === 'toolbar' ? t('filter_all_value') : undefined}
        value={current?.value as string | undefined}
        onChange={(v) => {
          const next = removeField(filter.field);
          if (v !== undefined && v !== null && v !== '') {
            next.push({ field: filter.field, operator: '=', value: v, type: 'simple' });
          }
          onChange(next);
        }}
      />
    );
  }

  if (filter.type === 'search') {
    return (
      <FilterSearchField
        label={label}
        placeholder={t('filter_search_placeholder')}
        value={searchDraft}
        onChange={(raw) => {
          onSearchDraft(filter.field, raw);
        }}
        onCommit={(raw) => {
          const next = removeField(filter.field);
          const trimmed = raw.trim();
          if (trimmed.length >= 2) {
            next.push({ field: filter.field, operator: 'like', value: `%${trimmed}%`, type: 'search' });
          }
          onChange(next);
        }}
      />
    );
  }

  return null;
}

type Props = {
  filters: DashboardFilter[];
  runtimeFilters: RuntimeFilter[];
  onChange: (filters: RuntimeFilter[]) => void;
  fetchOptions?: (
    field: string,
    dataSourceId: string,
    ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string },
  ) => Promise<unknown>;
  fetchFieldStats?: (
    field: string,
    dataSourceId: string,
    ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string },
  ) => Promise<{ min?: unknown; max?: unknown }>;
  layout?: FilterBarLayout;
  minimal?: boolean;
  onClearAll?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** The 'toolbar' layout's own refresh/reset buttons -- default on for
   * standalone consumers (embed/shared/feed views), but a caller whose page
   * already has these actions elsewhere (e.g. the studio's own toolbar) can
   * turn them off here to avoid showing two controls that do the same
   * thing. */
  showToolbarActions?: boolean;
};

export function GlobalFiltersBar({
  filters,
  runtimeFilters,
  onChange,
  fetchOptions,
  fetchFieldStats,
  layout = 'panel',
  minimal = false,
  onClearAll,
  onRefresh,
  refreshing = false,
  showToolbarActions = true,
}: Props) {
  const t = useTranslations('dashboards');
  const [searchDrafts, setSearchDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setSearchDrafts((prev) => {
      const next = { ...prev };
      filters.forEach((filter) => {
        if (filter.type !== 'search') return;
        const current = runtimeFilters.find((f) => f.field === filter.field && f.operator === 'like');
        next[filter.field] =
          current?.value != null ? String(current.value).replace(/^%|%$/g, '') : '';
      });
      return next;
    });
  }, [filters, runtimeFilters]);

  if (!filters.length) return null;

  // Clears only the selections (never widgets or the filters themselves), with Undo.
  const clearAll = () => {
    setSearchDrafts({});
    clearFiltersWithUndo(
      runtimeFilters,
      (next) => (next.length === 0 && onClearAll ? onClearAll() : onChange(next)),
      { cleared: t('filters_cleared'), undo: t('undo') },
    );
  };

  const hasActive = runtimeFilters.length > 0;

  const clearControl = hasActive ? (
    minimal ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="icon-only-btn"
            aria-label={t('clear_filters')}
            onClick={clearAll}
          >
            <Eraser />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t('clear_filters_tip')}</TooltipContent>
      </Tooltip>
    ) : (
      <Button variant="link" size="sm" onClick={clearAll}>
        <Eraser />
        {t('clear_filters')}
      </Button>
    )
  ) : null;

  const toolbarResetControl = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          onClick={clearAll}
          disabled={!hasActive}
          className="report-filter-reset-button"
        >
          <Eraser />
          {t('reset')}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('clear_filters_tip')}</TooltipContent>
    </Tooltip>
  );
  const toolbarRefreshControl = onRefresh ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onRefresh}
          disabled={refreshing}
          className="icon-only-btn"
          aria-label={t('refresh_data')}
        >
          {refreshing ? <Spinner /> : <RefreshCw />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('refresh_tooltip')}</TooltipContent>
    </Tooltip>
  ) : null;

  const rows = filters.map((filter) => (
    <ReportFilterRow
      key={filter.id || filter.field}
      filter={filter}
      runtimeFilters={runtimeFilters}
      layout={layout}
      fetchOptions={fetchOptions}
      fetchFieldStats={fetchFieldStats}
      onChange={onChange}
      searchDraft={searchDrafts[filter.field] ?? ''}
      onSearchDraft={(field, value) => setSearchDrafts((prev) => ({ ...prev, [field]: value }))}
    />
  ));

  if (layout === 'panel') {
    return (
      <AicserUi>
      <div className="report-filter-panel">
        {filters.map((filter, index) => (
          <React.Fragment key={filter.id || filter.field}>
            {index > 0 && <hr className="report-filter-hrule" />}
            <div className="report-filter-panel-item">{rows[index]}</div>
          </React.Fragment>
        ))}
        {clearControl && (
          <>
            <hr className="report-filter-hrule" />
            <div className="report-filter-panel-footer">{clearControl}</div>
          </>
        )}
      </div>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
    <div className="report-filter-toolbar">
      <div className="report-filter-toolbar-title">{t('global_filters_label')}:</div>
      <div className="report-filter-toolbar-track">
        {filters.map((filter, index) => (
          <div className="report-filter-toolbar-item" key={filter.id || filter.field}>
            {rows[index]}
          </div>
        ))}
      </div>
      {showToolbarActions ? (
        <div className="report-filter-toolbar-actions">
          {toolbarRefreshControl}
          {toolbarResetControl}
        </div>
      ) : null}
    </div>
    </AicserUi>
  );
}

export default GlobalFiltersBar;
