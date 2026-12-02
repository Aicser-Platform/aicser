'use client';

import React from 'react';
import { Filter, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import type { RuntimeFilter } from '../../utils/filterOperators';
import { inferFilterLabel } from '../../utils/filterInference';

/**
 * The filters set by clicking a chart, shown above the dashboard with a way back. Without it,
 * clicking a slice changed every number with nothing on screen saying why (Power BI shows the
 * same with its "filtered by" indicator).
 */
export function CrossFilterChips({
  runtimeFilters,
  onRemove,
}: {
  runtimeFilters: RuntimeFilter[];
  onRemove: (field: string) => void;
}) {
  const active = runtimeFilters.filter((f) => f.crossFilter);
  return active.length ? <ActiveCrossFilters active={active} onRemove={onRemove} /> : null;
}

const hasValue = (v: unknown): boolean =>
  !(v === null || v === undefined || v === '' || (Array.isArray(v) && (v.length === 0 || v.every((x) => x === null || x === ''))));

/**
 * Every filter in effect, from the slicers and from clicking charts, in one row: each one
 * removable, and one Clear all. What changes the numbers is always on screen.
 */
export function ActiveFilterChips({
  runtimeFilters,
  onChange,
}: {
  runtimeFilters: RuntimeFilter[];
  onChange: (next: RuntimeFilter[]) => void;
}) {
  const active = runtimeFilters.filter((f) => hasValue(f.value));
  if (!active.length) return null;
  return (
    <ActiveCrossFilters
      active={active}
      onRemove={(field) => onChange(runtimeFilters.filter((f) => f.field !== field))}
      onClearAll={() => onChange([])}
    />
  );
}

function ActiveCrossFilters({
  active,
  onRemove,
  onClearAll,
}: {
  active: RuntimeFilter[];
  onRemove: (field: string) => void;
  onClearAll?: () => void;
}) {
  const t = useTranslations('dashboard_viewer');
  const tCommon = useTranslations('common');

  const show = (v: unknown): string => {
    if (Array.isArray(v)) return v.map(show).join(', ');
    if (v === true || v === 'true') return tCommon('yes');
    if (v === false || v === 'false') return tCommon('no');
    return String(v ?? '');
  };

  return (
    <AicserUi>
      <div className="cross-filter-chips" role="status">
        <Filter className="size-3.5" aria-hidden />
        <span className="cross-filter-chips-label">{t('cross_filter_active')}</span>
        {active.map((f) => (
          <Badge key={`${f.field}-${f.operator}`} variant="outline" className="h-auto gap-1 py-0.5">
            {inferFilterLabel(f.field.split('.').pop() || f.field)}: {show(f.value)}
            <button
              type="button"
              className="inline-flex text-muted-foreground hover:text-foreground"
              aria-label={t('cross_filter_clear')}
              onClick={() => onRemove(f.field)}
            >
              <X className="size-3" />
            </button>
          </Badge>
        ))}
        {active.length > 1 ? (
          <Button
            variant="link"
            size="sm"
            className="h-auto px-1"
            onClick={() => (onClearAll ? onClearAll() : active.forEach((f) => onRemove(f.field)))}
          >
            {t('cross_filter_clear')}
          </Button>
        ) : null}
      </div>
    </AicserUi>
  );
}
