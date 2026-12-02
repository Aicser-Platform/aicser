'use client';

import React from 'react';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { getSingleDateValue } from '../../utils/filterOperators';
import { FilterControlShell } from '../FilterControlShell';

type Props = {
  label: string;
  field: string;
  runtimeFilters: Array<{ field: string; operator: string; value: unknown }>;
  placeholder?: string;
  onChange: (value: string | null) => void;
  disabled?: boolean;
  variant?: 'report' | 'slicer';
};

export function FilterSingleDateField({
  label,
  field,
  runtimeFilters,
  placeholder,
  onChange,
  disabled = false,
  variant = 'report',
}: Props) {
  const current = getSingleDateValue(field, runtimeFilters);
  const picker = (
    <Input
      type="date"
      disabled={disabled}
      className="h-7 w-full"
      placeholder={placeholder}
      aria-label={label}
      value={current ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
    />
  );

  if (variant === 'slicer') return <AicserUi>{picker}</AicserUi>;
  return <FilterControlShell label={label}>{picker}</FilterControlShell>;
}
