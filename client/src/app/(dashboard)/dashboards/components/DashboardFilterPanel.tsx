'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import type { DashboardFilter, DashboardParameter, ParameterValues } from '@/types/dashboard';
import { DashboardParameterFields } from './DashboardParameterFields';
import { GlobalFiltersBar } from './GlobalFiltersBar';
import type { RuntimeFilter } from '../utils/filterOperators';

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
  showToolbarActions?: boolean;
  onRemoveFilter?: (filter: DashboardFilter) => void;
  onEditFilters?: () => void;
  addFilter?: (close: () => void) => React.ReactNode;
  /** Dashboard parameters, shown above the filters. */
  parameters?: DashboardParameter[];
  parameterValues?: ParameterValues;
  onParameterChange?: (id: string, values: Array<string | number>) => void;
  loadParameterOptions?: (id: string) => Promise<Array<string | number>>;
};

/**
 * The dashboard's filters and parameters, in one row above the charts.
 * Canvas slicers remain on the grid; this hosts dashboard/page filters only.
 */
export function DashboardFilterPanel({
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
  parameters = [],
  parameterValues = {},
  onParameterChange,
  loadParameterOptions,
}: Props) {
  const t = useTranslations('dashboards');

  const showParameters = parameters.length > 0 && !!onParameterChange;
  if (!filters.length && !showParameters && !addFilter) return null;

  return (
    <AicserUi>
      <section className="dashboard-filter-bar" aria-label={t('dashboard_filter_strip_aria')}>
        {showParameters ? (
          <DashboardParameterFields
            parameters={parameters}
            values={parameterValues}
            onChange={(id, values) => onParameterChange?.(id, values)}
            loadOptions={loadParameterOptions}
          />
        ) : null}
        <GlobalFiltersBar
          filters={filters}
          runtimeFilters={runtimeFilters}
          onChange={onChange}
          fetchOptions={fetchOptions}
          fetchFieldStats={fetchFieldStats}
          onClearAll={onClearAll}
          onRefresh={onRefresh}
          refreshing={refreshing}
          showToolbarActions={showToolbarActions}
          onRemoveFilter={onRemoveFilter}
          onEditFilters={onEditFilters}
          addFilter={addFilter}
        />
      </section>
    </AicserUi>
  );
}

export default DashboardFilterPanel;
