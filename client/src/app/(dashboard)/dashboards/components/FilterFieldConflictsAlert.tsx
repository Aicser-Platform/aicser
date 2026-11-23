'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { AicserUi } from '@/components/aicser-ui/scope';
import type { FilterFieldConflict } from '../utils/filterConflicts';

type Props = {
  conflicts: FilterFieldConflict[];
  compact?: boolean;
};

export function FilterFieldConflictsAlert({ conflicts, compact = false }: Props) {
  const t = useTranslations('dashboards');

  if (!conflicts.length) return null;

  const description = conflicts
    .map((c) => {
      const parts: string[] = [];
      if (c.sources.includes('global')) parts.push(t('filter_conflict_global'));
      if (c.sources.includes('page')) parts.push(t('filter_conflict_page'));
      if (c.sources.includes('slicer')) {
        parts.push(t('filter_conflict_slicer', { count: c.slicerWidgetIds.length }));
      }
      return t('filter_conflict_line', { field: c.field, sources: parts.join(', ') });
    })
    .join(' ');

  return (
    <AicserUi>
      <Alert
        variant="warning"
        className={compact ? 'filter-conflicts-alert-compact' : 'filter-conflicts-alert'}
        title={t('filter_conflict_title')}
        style={{ marginBottom: compact ? 8 : 12 }}
      >
        {description}
      </Alert>
    </AicserUi>
  );
}
