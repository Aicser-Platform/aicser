'use client';

import React from 'react';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Slider } from '@/components/aicser-ui/slider';
import { getNumericRangeValue } from '../../utils/filterOperators';
import { FilterControlShell } from '../FilterControlShell';

type Props = {
  label: string;
  field: string;
  runtimeFilters: Array<{ field: string; operator: string; value: unknown }>;
  min: number;
  max: number;
  onChange: (range: [number, number]) => void;
  disabled?: boolean;
  variant?: 'report' | 'slicer';
  resetLabel?: string;
};

export function FilterNumericRangeField({
  label,
  field,
  runtimeFilters,
  min,
  max,
  onChange,
  disabled = false,
  variant = 'report',
  resetLabel,
}: Props) {
  const raw = getNumericRangeValue(field, runtimeFilters, min, max);
  const value: [number, number] = [
    Number.isFinite(raw[0]) ? raw[0] : min,
    Number.isFinite(raw[1]) ? raw[1] : max,
  ];
  const isDefault = value[0] === min && value[1] === max;
  const rangeLabel = `${value[0].toLocaleString()} – ${value[1].toLocaleString()}`;

  const slider = (
    <>
      <Slider
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        thumbLabel={label}
        onValueChange={(v) => {
          if (!Array.isArray(v) || v.length < 2) return;
          onChange([v[0] ?? min, v[1] ?? max]);
        }}
      />
      {variant === 'slicer' && !isDefault && resetLabel ? (
        <Button variant="link" size="sm" className="h-auto px-0 text-[11px]" onClick={() => onChange([min, max])}>
          {resetLabel}
        </Button>
      ) : null}
    </>
  );

  if (variant === 'slicer') {
    return (
      <AicserUi>
        <div className="filter-field-slicer filter-field-numeric">
          <div className="filter-field-numeric-header">
            <span className="gfb-field-label">{label}</span>
            <span className="gfb-slider-value">{rangeLabel}</span>
          </div>
          {slider}
        </div>
      </AicserUi>
    );
  }

  return (
    <FilterControlShell label={label} trailing={<span className="gfb-slider-value">{rangeLabel}</span>}>
      {slider}
    </FilterControlShell>
  );
}
