'use client';

import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, Pencil, RefreshCw, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Spinner } from '@/components/aicser-ui/spinner';
import type { DashboardFilter } from '@/types/dashboard';
import { filterSummary, isYearList, pickedValues } from '../utils/filterSummary';
import type { RuntimeFilter } from '../utils/filterOperators';

type Option = { label: string; value: string };

type Props = {
  filter: DashboardFilter;
  runtimeFilters: RuntimeFilter[];
  onChange: (filters: RuntimeFilter[]) => void;
  /** Choices of a dropdown or multi-select filter. */
  options: Option[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  /** The control of any other kind of filter (dates, range, text), shown when the pill opens. */
  children?: React.ReactNode;
  /** Editing the dashboard: take the filter off, or open its settings. */
  onRemove?: () => void;
  onEdit?: () => void;
};

/** Past this many choices a list gets a search box. */
const SEARCH_FROM = 8;

/**
 * One dashboard filter as a pill: "Province: All ▾". Years show side by side, one click each;
 * everything else opens under the pill.
 */
export function FilterPill({
  filter,
  runtimeFilters,
  onChange,
  options,
  loading,
  failed,
  onRetry,
  children,
  onRemove,
  onEdit,
}: Props) {
  const t = useTranslations('dashboards');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const label = filter.name?.trim() || filter.field;
  const isList = filter.type === 'dropdown' || filter.type === 'checkbox';
  const multi = filter.type === 'checkbox';
  const picked = pickedValues(filter, runtimeFilters);
  const summary = filterSummary(filter, runtimeFilters, options, t);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const setPicked = (values: string[]) => {
    const rest = runtimeFilters.filter((f) => f.field !== filter.field);
    if (values.length) {
      rest.push(
        multi
          ? { field: filter.field, operator: 'in', value: values, type: 'simple' }
          : { field: filter.field, operator: '=', value: values[0], type: 'simple' }
      );
    }
    onChange(rest);
  };

  const choose = (value: string) => {
    if (multi) {
      setPicked(picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value]);
      return;
    }
    setPicked([value]);
    setOpen(false);
  };

  const removeButton = onRemove ? (
    <Button
      variant="ghost"
      size="icon-xs"
      className="filter-pill-remove"
      aria-label={`${t('remove')}: ${label}`}
      title={t('remove')}
      onClick={onRemove}
    >
      <X />
    </Button>
  ) : null;

  // A filter saved without a column has nothing to filter by: its author is sent to its settings.
  if (!filter.field) {
    return onEdit ? (
      <div className="filter-pill-group">
        <Button variant="outline" size="sm" className="filter-pill filter-pill--unfinished" onClick={onEdit}>
          {label}: {t('filter_pick_column')}
        </Button>
        {removeButton}
      </div>
    ) : null;
  }

  if (filter.type === 'dropdown' && isYearList(options)) {
    return (
      <div className="filter-pill-group">
        <YearSegments
          label={label}
          years={options.map((o) => o.value).sort()}
          picked={picked}
          onPick={(year) => setPicked(year ? [year] : [])}
        />
        {removeButton}
      </div>
    );
  }

  return (
    <div className="filter-pill-group">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery('');
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={`filter-pill${summary ? ' is-active' : ''}`}
            title={`${label}: ${summary || t('filter_all_value')}`}
          >
            <span className="filter-pill-label">{label}:</span>
            <span className="filter-pill-value">{summary || t('filter_all_value')}</span>
            <ChevronDown aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className={isList ? 'w-64 gap-1 p-1.5' : 'w-80 p-3'}>
          {isList ? (
            <>
              {options.length > SEARCH_FROM ? (
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('filter_search_placeholder')}
                  aria-label={`${t('filter_search_placeholder')} ${label}`}
                  className="h-8"
                />
              ) : null}
              {failed ? (
                <div className="filter-pill-note">
                  {t('filter_options_failed')}
                  <Button variant="ghost" size="icon-xs" aria-label={t('retry')} onClick={onRetry}>
                    <RefreshCw />
                  </Button>
                </div>
              ) : loading && !options.length ? (
                <div className="filter-pill-note">
                  <Spinner />
                </div>
              ) : (
                <div className="filter-pill-list" role="listbox" aria-label={label} aria-multiselectable={multi}>
                  {!query ? (
                    <PillOption
                      label={t('filter_all_value')}
                      on={!picked.length}
                      onPick={() => {
                        setPicked([]);
                        setOpen(false);
                      }}
                    />
                  ) : null}
                  {shown.map((o) => (
                    <PillOption
                      key={o.value}
                      label={o.label}
                      on={picked.includes(o.value)}
                      onPick={() => choose(o.value)}
                    />
                  ))}
                  {!shown.length ? <div className="filter-pill-note">{t('filter_options_empty')}</div> : null}
                </div>
              )}
            </>
          ) : (
            children
          )}
          {onEdit ? (
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start text-muted-foreground"
              onClick={() => {
                setOpen(false);
                onEdit();
              }}
            >
              <Pencil />
              {t('filter_edit')}
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
      {removeButton}
    </div>
  );
}

/** Years side by side; picking the one that's on lets every year through again. */
export function YearSegments({
  label,
  years,
  picked,
  onPick,
}: {
  label: string;
  years: string[];
  picked: string[];
  onPick: (year: string | null) => void;
}) {
  return (
    <div className="filter-pill-segments" role="group" aria-label={label} title={label}>
      {years.map((year) => {
        const on = picked.includes(year);
        return (
          <button
            key={year}
            type="button"
            aria-pressed={on}
            className={`filter-pill-segment${on ? ' is-on' : ''}`}
            onClick={() => onPick(on ? null : year)}
          >
            {year}
          </button>
        );
      })}
    </div>
  );
}

function PillOption({ label, on, onPick }: { label: string; on: boolean; onPick: () => void }) {
  return (
    <button type="button" role="option" aria-selected={on} className="filter-pill-option" onClick={onPick}>
      <span className="truncate">{label}</span>
      {on ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
    </button>
  );
}

export default FilterPill;
