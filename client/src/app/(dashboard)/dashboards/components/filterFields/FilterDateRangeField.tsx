'use client';

import React, { useMemo, useState } from 'react';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import {
  detectDatePresetKey,
  presetRangeByKey,
  type DatePresetKey,
  type ResolvedDatePreset,
} from '../../utils/dateFilterPresets';
import { getDateRangeValue } from '../../utils/filterOperators';
import { FilterControlShell } from '../FilterControlShell';
import { FilterDatePresetChips } from '../FilterDatePresetChips';

type Props = {
  label: string;
  field: string;
  runtimeFilters: Array<{ field: string; operator: string; value: unknown }>;
  presets: ResolvedDatePreset[];
  onChange: (from: string | null, to: string | null) => void;
  disabled?: boolean;
  /** Slicer passes range object via onFilter — when set, uses compact slicer chrome */
  variant?: 'report' | 'slicer';
  presentation?: 'presets' | 'range';
  displayRange?: [unknown, unknown];
  onClear?: () => void;
  clearLabel?: string;
};

function toDateInput(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = value instanceof Date ? value : new Date(value as string | number);
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function FilterDateRangeField({
  label,
  field,
  runtimeFilters,
  presets,
  onChange,
  disabled = false,
  variant = 'report',
  presentation = 'presets',
  displayRange,
  onClear,
  clearLabel,
}: Props) {
  const [activePreset, setActivePreset] = useState<DatePresetKey | null>(null);
  const [showCustom, setShowCustom] = useState(false);
  const [from, to] = getDateRangeValue(field, runtimeFilters);
  const displayFrom = from;
  const displayTo = to;
  const minBound = toDateInput(displayRange?.[0]);
  const maxBound = toDateInput(displayRange?.[1]);
  const detectedPreset = useMemo(() => detectDatePresetKey(from, to), [from, to]);
  const resolvedPreset = activePreset ?? detectedPreset;

  const handlePreset = (preset: ResolvedDatePreset) => {
    if (preset.key === 'custom') {
      setActivePreset('custom');
      setShowCustom(true);
      return;
    }
    setActivePreset(preset.key);
    setShowCustom(false);
    const range = presetRangeByKey(preset.key);
    onChange(range.from || null, range.to || null);
  };

  const showCustomPicker = showCustom || resolvedPreset === 'custom';

  const emit = (nextFrom: string, nextTo: string) => {
    if (!nextFrom && !nextTo) setActivePreset(null);
    onChange(nextFrom || null, nextTo || null);
  };

  const rangePicker = (
    <div className="gfb-date-range-picker flex w-full gap-2">
      <Input
        type="date"
        disabled={disabled}
        className="h-7 min-w-0 flex-1"
        aria-label={label}
        min={minBound ?? undefined}
        max={displayTo || maxBound || undefined}
        value={displayFrom ?? ''}
        onChange={(e) => emit(e.target.value, displayTo ?? '')}
      />
      <Input
        type="date"
        disabled={disabled}
        className="h-7 min-w-0 flex-1"
        aria-label={label}
        min={displayFrom || minBound || undefined}
        max={maxBound ?? undefined}
        value={displayTo ?? ''}
        onChange={(e) => emit(displayFrom ?? '', e.target.value)}
      />
    </div>
  );

  const body = presentation === 'range' ? (
    rangePicker
  ) : (
    <>
      <FilterDatePresetChips
        presets={presets}
        activeKey={resolvedPreset}
        disabled={disabled}
        onSelect={(key) => {
          const preset = presets.find((p) => p.key === key);
          if (preset) handlePreset(preset);
        }}
      />
      {showCustomPicker && (
        <div className="mt-2">{rangePicker}</div>
      )}
      {variant === 'slicer' && (resolvedPreset || from) && onClear && clearLabel ? (
        <button type="button" className="filter-field-clear-link" onClick={onClear} disabled={disabled}>
          {clearLabel}
        </button>
      ) : null}
    </>
  );

  if (variant === 'slicer') {
    return <AicserUi><div className="filter-field-slicer">{body}</div></AicserUi>;
  }

  return <FilterControlShell label={label} className="gfb-daterange-control-wrap">{body}</FilterControlShell>;
}
