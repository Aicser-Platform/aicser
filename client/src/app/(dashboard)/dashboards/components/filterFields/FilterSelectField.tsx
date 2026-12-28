'use client';

import React, { useMemo, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { FilterControlShell } from '../FilterControlShell';

type Option = { label: string; value: string };
const EMPTY_OPTION_VALUE = '__dashboard_filter_all__';

type Props = {
  label: string;
  placeholder?: string;
  options: Option[];
  loading?: boolean;
  emptyLabel?: string;
  value?: string | string[];
  mode?: 'single' | 'multi';
  maxTagCount?: number;
  disabled?: boolean;
  onChange: (value: string | string[] | null) => void;
  variant?: 'report' | 'slicer';
  showSearch?: boolean;
  emptyOptionLabel?: string;
  showSelectAll?: boolean;
  selectAllLabel?: string;
  clearAllLabel?: string;
  /** The values could not be read: a retry shows beside the control. */
  failed?: boolean;
  retryLabel?: string;
  onRetry?: () => void;
};

export function FilterSelectField({
  label,
  placeholder,
  options,
  loading = false,
  emptyLabel,
  value,
  mode = 'single',
  maxTagCount,
  disabled = false,
  onChange,
  variant = 'report',
  showSearch = true,
  emptyOptionLabel,
  showSelectAll = false,
  selectAllLabel,
  clearAllLabel,
  failed = false,
  retryLabel,
  onRetry,
}: Props) {
  const isMulti = mode === 'multi';
  const selectedArr = Array.isArray(value) ? value : value ? [value] : [];
  const allValues = options.map((o) => o.value);
  const allSelected = allValues.length > 0 && allValues.every((v) => selectedArr.includes(v));
  const effectiveOptions =
    emptyOptionLabel && !isMulti
      ? [{ label: emptyOptionLabel, value: EMPTY_OPTION_VALUE }, ...options]
      : options;
  const effectiveValue =
    emptyOptionLabel && !isMulti && (value == null || value === '')
      ? EMPTY_OPTION_VALUE
      : value;

  const select = isMulti ? (
    <MultiFilterSelect
      label={label}
      placeholder={placeholder}
      options={options}
      loading={loading}
      emptyLabel={emptyLabel}
      selected={selectedArr}
      maxTagCount={maxTagCount}
      disabled={disabled}
      showSearch={showSearch}
      showSelectAll={showSelectAll && !disabled && options.length > 1}
      allSelected={allSelected}
      selectAllLabel={selectAllLabel}
      clearAllLabel={clearAllLabel}
      onChange={(next) => onChange(next)}
      onToggleAll={() => onChange(allSelected ? [] : allValues)}
    />
  ) : showSearch ? (
    <div className="flex w-full items-center gap-1">
      <Combobox
        className="min-w-0 flex-1"
        size="sm"
        aria-label={label}
        placeholder={placeholder}
        emptyText={emptyLabel || 'No results.'}
        disabled={disabled || loading}
        value={typeof effectiveValue === 'string' ? effectiveValue : null}
        options={effectiveOptions.map((o) => ({ value: o.value, label: o.label }))}
        onChange={(v) => {
          if (v === EMPTY_OPTION_VALUE) onChange(null);
          else onChange(v);
        }}
      />
      {loading ? <Spinner className="size-3.5 shrink-0" /> : null}
      {effectiveValue && effectiveValue !== EMPTY_OPTION_VALUE ? (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={clearAllLabel || 'Clear'}
          disabled={disabled}
          onClick={() => onChange(null)}
        >
          <X />
        </Button>
      ) : null}
    </div>
  ) : (
    <NativeSelect
      aria-label={label}
      className="w-full"
      size="sm"
      disabled={disabled || loading}
      value={typeof effectiveValue === 'string' ? effectiveValue : ''}
      onChange={(e) => {
        const v = e.target.value;
        if (!v || v === EMPTY_OPTION_VALUE) onChange(null);
        else onChange(v);
      }}
    >
      <NativeSelectOption value="">{placeholder || ''}</NativeSelectOption>
      {effectiveOptions.map((o) => (
        <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
      ))}
    </NativeSelect>
  );

  const control =
    failed && onRetry && !loading ? (
      <div className="flex w-full items-center gap-1">
        <div className="min-w-0 flex-1">{select}</div>
        <Button variant="ghost" size="icon-xs" aria-label={retryLabel || 'Retry'} title={retryLabel} onClick={onRetry}>
          <RefreshCw />
        </Button>
      </div>
    ) : (
      select
    );
  if (variant === 'slicer') return <AicserUi>{control}</AicserUi>;
  return <FilterControlShell label={label}>{control}</FilterControlShell>;
}

function MultiFilterSelect({
  label,
  placeholder,
  options,
  loading,
  emptyLabel,
  selected,
  maxTagCount,
  disabled,
  showSearch,
  showSelectAll,
  allSelected,
  selectAllLabel,
  clearAllLabel,
  onChange,
  onToggleAll,
}: {
  label: string;
  placeholder?: string;
  options: Option[];
  loading: boolean;
  emptyLabel?: string;
  selected: string[];
  maxTagCount?: number;
  disabled: boolean;
  showSearch: boolean;
  showSelectAll: boolean;
  allSelected: boolean;
  selectAllLabel?: string;
  clearAllLabel?: string;
  onChange: (next: string[]) => void;
  onToggleAll: () => void;
}) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!showSearch || !q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query, showSearch]);
  const labels = new Map(options.map((o) => [o.value, o.label]));
  const visibleTags = maxTagCount != null ? selected.slice(0, maxTagCount) : selected;
  const extra = maxTagCount != null ? Math.max(0, selected.length - maxTagCount) : 0;

  const toggle = (value: string) => {
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  };

  return (
    <div className="flex w-full items-center gap-1">
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-label={label}
            className="h-7 min-w-0 flex-1 justify-start font-normal"
          >
            {selected.length ? (
              <span className="truncate">
                {visibleTags.map((v) => labels.get(v) || v).join(', ')}
                {extra > 0 ? ` +${extra}` : ''}
              </span>
            ) : (
              <span className="truncate text-muted-foreground">{placeholder}</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-2">
          {showSelectAll ? (
            <Button variant="link" size="sm" className="h-auto px-1" onClick={onToggleAll}>
              {allSelected ? clearAllLabel : selectAllLabel}
            </Button>
          ) : null}
          {showSearch ? (
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              className="h-7"
              aria-label={label}
            />
          ) : null}
          <div className="max-h-60 overflow-y-auto">
            {loading ? (
              <div className="flex justify-center py-3"><Spinner /></div>
            ) : shown.length === 0 ? (
              <p className="m-0 px-1 py-2 text-sm text-muted-foreground">{emptyLabel || 'No results.'}</p>
            ) : (
              shown.map((o) => (
                <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-muted">
                  <Checkbox checked={selected.includes(o.value)} onCheckedChange={() => toggle(o.value)} />
                  <span className="min-w-0 truncate">{o.label}</span>
                </label>
              ))
            )}
          </div>
        </PopoverContent>
      </Popover>
      {loading ? <Spinner className="size-3.5 shrink-0" /> : null}
      {selected.length ? (
        <Button variant="ghost" size="icon-xs" aria-label={clearAllLabel || 'Clear'} disabled={disabled} onClick={() => onChange([])}>
          <X />
        </Button>
      ) : null}
    </div>
  );
}
