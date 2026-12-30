'use client';

import { clearFiltersWithUndo } from '../utils/undoableFilterClear';
import React, { useEffect, useMemo, useState } from 'react';
import { ListFilter, RefreshCw, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { DashboardFilter } from '@/types/dashboard';
import { resolveDatePresets } from '../utils/dateFilterPresets';
import { getDateRangeValue, type RuntimeFilter } from '../utils/filterOperators';
import {
  FilterDateRangeField,
  FilterSingleDateField,
  FilterNumericRangeField,
  FilterSearchField,
} from './filterFields';
import { FilterPill, YearSegments } from './FilterPill';
import { wholeYear, yearsCovered } from '../utils/filterSummary';
import { useFilterOptionsLoader } from '../hooks/useFilterOptionsLoader';

type FilterRowProps = {
  filter: DashboardFilter;
  runtimeFilters: RuntimeFilter[];
  fetchOptions?: Props['fetchOptions'];
  fetchFieldStats?: Props['fetchFieldStats'];
  onChange: (filters: RuntimeFilter[]) => void;
  searchDraft: string;
  onSearchDraft: (field: string, value: string) => void;
  onRemove?: () => void;
  onEdit?: () => void;
};

/** A filter's pill, with its choices or its control inside. */
function FilterRow({
  filter,
  runtimeFilters,
  fetchOptions,
  fetchFieldStats,
  onChange,
  searchDraft,
  onSearchDraft,
  onRemove,
  onEdit,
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
    { tableName: filter.tableName, id: filter.id, staticOptions: filter.options, enabled: needsOptions }
  );
  const [fieldStats, setFieldStats] = useState<{ min?: unknown; max?: unknown }>({});

  // A slider without set bounds runs over the column's own range (read once, so it doesn't move as other filters change).
  const sliderNeedsBounds = filter.type === 'slider' && (filter.numericMin == null || filter.numericMax == null);
  // A date filter offers the years the column covers.
  const wantsStats = sliderNeedsBounds || filter.type === 'dateRange';
  useEffect(() => {
    if (!wantsStats || !fetchFieldStats || !filter.field || !filter.dataSourceId) {
      setFieldStats({});
      return;
    }
    let cancelled = false;
    fetchFieldStats(filter.field, filter.dataSourceId, {
      tableName: filter.tableName,
      runtimeFilters: [],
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
  }, [fetchFieldStats, filter.dataSourceId, filter.field, filter.tableName, wantsStats]);

  const removeField = (field: string) => runtimeFilters.filter((f) => f.field !== field);

  const control = () => {
    if (filter.type === 'dateRange') {
      const setRange = (from: string | null | undefined, to: string | null | undefined) => {
        const next = removeField(filter.field);
        if (from) next.push({ field: filter.field, operator: '>=', value: from, type: 'date' });
        if (to) next.push({ field: filter.field, operator: '<=', value: to, type: 'date' });
        onChange(next);
      };
      const years = yearsCovered(fieldStats.min, fieldStats.max);
      const pickedYear = wholeYear(...getDateRangeValue(filter.field, runtimeFilters));
      return (
        <div className="flex flex-col gap-3">
          {years.length ? (
            <YearSegments
              label={label}
              years={years}
              picked={pickedYear ? [pickedYear] : []}
              onPick={(year) => (year ? setRange(`${year}-01-01`, `${year}-12-31`) : setRange(null, null))}
            />
          ) : null}
          <FilterDateRangeField
            label={label}
            field={filter.field}
            runtimeFilters={runtimeFilters}
            presets={datePresets}
            onChange={setRange}
          />
        </div>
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
  };

  return (
    <FilterPill
      filter={filter}
      runtimeFilters={runtimeFilters}
      onChange={onChange}
      options={options}
      loading={loading}
      failed={failed}
      onRetry={() => void reload()}
      onRemove={onRemove}
      onEdit={onEdit}
    >
      {control()}
    </FilterPill>
  );
}

type Props = {
  filters: DashboardFilter[];
  runtimeFilters: RuntimeFilter[];
  onChange: (filters: RuntimeFilter[]) => void;
  fetchOptions?: (
    field: string,
    dataSourceId: string,
    ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string }
  ) => Promise<unknown>;
  fetchFieldStats?: (
    field: string,
    dataSourceId: string,
    ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string }
  ) => Promise<{ min?: unknown; max?: unknown }>;
  onClearAll?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** The bar's own refresh button -- default on for
   * standalone consumers (embed/shared/feed views); a caller whose page
   * already has it elsewhere (e.g. the studio's own toolbar) turns it off. */
  showToolbarActions?: boolean;
  /** Editing the dashboard: each filter can be taken off or opened in its settings, and `addFilter` shows
   * under "Add filter" (it closes the popover once a column is picked). */
  onRemoveFilter?: (filter: DashboardFilter) => void;
  onEditFilters?: () => void;
  addFilter?: (close: () => void) => React.ReactNode;
};

export function GlobalFiltersBar({
  filters,
  runtimeFilters,
  onChange,
  fetchOptions,
  fetchFieldStats,
  onClearAll,
  onRefresh,
  refreshing = false,
  showToolbarActions = true,
  onRemoveFilter,
  onEditFilters,
  addFilter,
}: Props) {
  const t = useTranslations('dashboards');
  const [searchDrafts, setSearchDrafts] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    setSearchDrafts((prev) => {
      const next = { ...prev };
      filters.forEach((filter) => {
        if (filter.type !== 'search') return;
        const current = runtimeFilters.find((f) => f.field === filter.field && f.operator === 'like');
        next[filter.field] = current?.value != null ? String(current.value).replace(/^%|%$/g, '') : '';
      });
      return next;
    });
  }, [filters, runtimeFilters]);

  if (!filters.length && !addFilter) return null;

  // Clears only the selections (never widgets or the filters themselves), with Undo.
  const clearAll = () => {
    setSearchDrafts({});
    clearFiltersWithUndo(runtimeFilters, (next) => (next.length === 0 && onClearAll ? onClearAll() : onChange(next)), {
      cleared: t('filters_cleared'),
      undo: t('undo'),
    });
  };

  const hasActive = runtimeFilters.length > 0;

  return (
    <AicserUi>
      <div className="report-filter-toolbar" role="group" aria-label={t('global_filters_label')}>
        {filters.map((filter) => (
          <FilterRow
            key={filter.id || filter.field}
            filter={filter}
            runtimeFilters={runtimeFilters}
            fetchOptions={fetchOptions}
            fetchFieldStats={fetchFieldStats}
            onChange={onChange}
            searchDraft={searchDrafts[filter.field] ?? ''}
            onSearchDraft={(field, value) => setSearchDrafts((prev) => ({ ...prev, [field]: value }))}
            onRemove={onRemoveFilter ? () => onRemoveFilter(filter) : undefined}
            onEdit={onEditFilters}
          />
        ))}
        {addFilter ? (
          <Popover open={adding} onOpenChange={setAdding}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="filter-pill filter-pill--add">
                <ListFilter />
                {t('add_filter')}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-2">
              {addFilter(() => setAdding(false))}
            </PopoverContent>
          </Popover>
        ) : null}
        {filters.length ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" className="filter-pill-reset" onClick={clearAll} disabled={!hasActive}>
                <RotateCcw />
                {t('reset')}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('clear_filters_tip')}</TooltipContent>
          </Tooltip>
        ) : null}
        {showToolbarActions && onRefresh ? (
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
        ) : null}
      </div>
    </AicserUi>
  );
}

export default GlobalFiltersBar;
