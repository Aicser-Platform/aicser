'use client';

import React, { useMemo, useState } from 'react';
import { Calendar, Hash, Type } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useDataSourceSchema } from '@/hooks/useDataSources';
import type { DashboardFilter } from '@/types/dashboard';
import type { WidgetInstance } from '../stores/dashboardStoreTypes';
import { inferPrimaryDataSourceId } from '../utils/filterFieldUsage';
import { buildQuickFilter, inferFilterLabel, inferFilterTypeFromColumn } from '../utils/filterInference';
import { getAllColumnsForDataSource, type SchemaTable } from '../utils/filterSchemaColumns';

type Props = {
  widgets: WidgetInstance[];
  dataSourceOptions: { value: string; label: string }[];
  /** Filters already on the dashboard: their columns can't be added twice. */
  filters: DashboardFilter[];
  onPick: (filter: DashboardFilter) => void;
  /** Opens the full filter settings (page filters, parameters, scope, defaults). */
  onManage?: () => void;
};

const MAX_SHOWN = 200;

const TYPE_ICON: Partial<Record<DashboardFilter['type'], React.ReactNode>> = {
  dateRange: <Calendar className="size-3.5" aria-hidden />,
  slider: <Hash className="size-3.5" aria-hidden />,
};

/** Pick a column, get a filter: the kind of control follows from the column. The tables the charts read come first. */
export function FilterColumnList({ widgets, dataSourceOptions, filters, onPick, onManage }: Props) {
  const t = useTranslations('dashboards');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);

  const sources = useMemo(() => {
    const used = new Set(widgets.map((w) => String(w.dataSourceId ?? '')).filter(Boolean));
    const onBoard = dataSourceOptions.filter((o) => used.has(o.value));
    return onBoard.length ? onBoard : dataSourceOptions;
  }, [widgets, dataSourceOptions]);
  const sourceId = picked ?? inferPrimaryDataSourceId(widgets) ?? sources[0]?.value ?? null;
  const { schema, isLoading } = useDataSourceSchema(sourceId);

  const { columns, tableCount } = useMemo(() => {
    if (!sourceId || !schema) return { columns: [], tableCount: 0 };
    const all = getAllColumnsForDataSource([{ id: sourceId, schema: schema as { tables?: SchemaTable[] } }], sourceId);
    const charted = new Set(
      widgets
        .filter((w) => String(w.dataSourceId) === sourceId)
        .map((w) => String((w.chartQuery as { tableName?: string } | undefined)?.tableName ?? ''))
    );
    const rank = (table?: string) => (table && charted.has(table) ? 0 : 1);
    return {
      columns: [...all].sort((a, b) => rank(a.tableName) - rank(b.tableName)),
      tableCount: new Set(all.map((c) => c.tableName)).size,
    };
  }, [schema, sourceId, widgets]);

  const q = query.trim().toLowerCase();
  const shown = columns
    .filter((c) => !q || `${c.label} ${inferFilterLabel(c.value)}`.toLowerCase().includes(q))
    .slice(0, MAX_SHOWN);
  const taken = new Set(filters.map((f) => f.field));

  return (
    <div className="flex flex-col gap-2">
      {sources.length > 1 ? (
        <NativeSelect
          size="sm"
          className="w-full"
          aria-label={t('data_source')}
          value={sourceId ?? ''}
          onChange={(e) => setPicked(e.target.value)}
        >
          {sources.map((o) => (
            <NativeSelectOption key={o.value} value={o.value}>
              {o.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : null}
      <Input
        className="h-8"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('filter_search_columns')}
        aria-label={t('filter_search_columns')}
      />
      <div className="filter-pill-list">
        {isLoading ? (
          <div className="filter-pill-note">
            <Spinner />
          </div>
        ) : shown.length ? (
          shown.map((c, i) => (
            <React.Fragment key={`${c.tableName}.${c.value}`}>
              {tableCount > 1 && c.tableName !== shown[i - 1]?.tableName ? (
                <div className="filter-column-table">{c.tableName}</div>
              ) : null}
              <button
                type="button"
                className="filter-pill-option"
                disabled={taken.has(c.value)}
                title={c.value}
                onClick={() =>
                  onPick(
                    buildQuickFilter({
                      field: c.value,
                      columnType: c.type,
                      dataSourceId: sourceId ?? undefined,
                      tableName: c.tableName,
                    })
                  )
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  {TYPE_ICON[inferFilterTypeFromColumn({ name: c.value, type: c.type })] ?? (
                    <Type className="size-3.5" aria-hidden />
                  )}
                  <span className="truncate">{inferFilterLabel(c.value)}</span>
                </span>
              </button>
            </React.Fragment>
          ))
        ) : (
          <div className="filter-pill-note">{t('filter_columns_empty')}</div>
        )}
      </div>
      {onManage ? (
        <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground" onClick={onManage}>
          {t('page_filters_manage_cta')}
        </Button>
      ) : null}
    </div>
  );
}

export default FilterColumnList;
