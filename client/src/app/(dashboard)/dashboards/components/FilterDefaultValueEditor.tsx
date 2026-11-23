'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/aicser-ui/input';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { AicserUi } from '@/components/aicser-ui/scope';
import type { DashboardFilter } from '@/types/dashboard';

type Props = {
  filter: DashboardFilter;
  onChange: (defaultValue: unknown) => void;
};

/** Date fields stay `YYYY-MM-DD` strings, the same shape DatePicker used to emit. */
export function FilterDefaultValueEditor({ filter, onChange }: Props) {
  const t = useTranslations('dashboards');

  if (filter.type === 'dateRange') {
    const range =
      Array.isArray(filter.defaultValue) && filter.defaultValue.length >= 2
        ? (filter.defaultValue as [string, string])
        : null;
    return (
      <AicserUi>
        <div className="flex w-[220px] gap-1">
          <Input
            type="date"
            className="h-7 min-w-0 flex-1"
            aria-label={t('filter_default_from')}
            value={range?.[0] ?? ''}
            onChange={(e) => {
              const from = e.target.value;
              const to = range?.[1] ?? '';
              if (!from && !to) onChange(undefined);
              else onChange([from, to]);
            }}
          />
          <Input
            type="date"
            className="h-7 min-w-0 flex-1"
            aria-label={t('filter_default_to')}
            value={range?.[1] ?? ''}
            onChange={(e) => {
              const from = range?.[0] ?? '';
              const to = e.target.value;
              if (!from && !to) onChange(undefined);
              else onChange([from, to]);
            }}
          />
        </div>
      </AicserUi>
    );
  }

  if (filter.type === 'date') {
    const val =
      typeof filter.defaultValue === 'string' && filter.defaultValue
        ? filter.defaultValue
        : '';
    return (
      <AicserUi>
        <Input
          type="date"
          className="h-7 w-[140px]"
          value={val}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      </AicserUi>
    );
  }

  if (filter.type === 'slider') {
    const range: [number, number] =
      Array.isArray(filter.defaultValue) && filter.defaultValue.length >= 2
        ? [Number(filter.defaultValue[0]) || 0, Number(filter.defaultValue[1]) || 100]
        : [filter.numericMin ?? 0, filter.numericMax ?? 100];
    return (
      <AicserUi>
        <div className="flex w-40 gap-1">
          <NumberInput
            className="min-w-0 flex-1"
            aria-label={t('filter_slider_min')}
            value={range[0]}
            onChange={(v) => onChange([v ?? 0, range[1]])}
          />
          <NumberInput
            className="min-w-0 flex-1"
            aria-label={t('filter_slider_max')}
            value={range[1]}
            onChange={(v) => onChange([range[0], v ?? 100])}
          />
        </div>
      </AicserUi>
    );
  }

  if (filter.type === 'checkbox') {
    const raw = Array.isArray(filter.defaultValue)
      ? (filter.defaultValue as string[]).join(', ')
      : filter.defaultValue != null
        ? String(filter.defaultValue)
        : '';
    return (
      <AicserUi>
        <Input
          className="h-7 w-[140px]"
          placeholder={t('filter_default_multi_hint')}
          value={raw}
          onChange={(e) => {
            const parts = e.target.value
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            onChange(parts.length ? parts : undefined);
          }}
        />
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <Input
        className="h-7 w-[120px]"
        placeholder={t('filter_default_placeholder')}
        value={filter.defaultValue != null ? String(filter.defaultValue) : ''}
        onChange={(e) => onChange(e.target.value || undefined)}
      />
    </AicserUi>
  );
}
