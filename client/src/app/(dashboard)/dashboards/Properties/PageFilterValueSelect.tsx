'use client';

import React, { useState } from 'react';
import { X } from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useFilterOptionsLoader } from '../hooks/useFilterOptionsLoader';
import type { RuntimeFilter } from '../utils/filterOperators';
import type { DashboardFilter } from '@/types/dashboard';
import { useUiText } from '@/lib/i18n/uiText';

type FetchOptionsFn = (
  field: string,
  dataSourceId: string,
  ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string },
) => Promise<unknown>;

type Props = {
  filter: DashboardFilter;
  runtimeFilters: RuntimeFilter[];
  valueAsArray: string[];
  onChange: (vals: string[]) => void;
  fetchOptions?: FetchOptionsFn;
  /** Fallback when filter.config omits dataSourceId */
  fallbackDataSourceId?: string;
  fallbackTableName?: string;
};

/** Page/global filter control with distinct value loading (Power BI style). */
export function PageFilterValueSelect({
  filter,
  runtimeFilters,
  valueAsArray,
  onChange,
  fetchOptions,
  fallbackDataSourceId,
  fallbackTableName,
}: Props) {
  const uiText = useUiText();
  const dataSourceId = filter.dataSourceId || fallbackDataSourceId;
  const tableName = filter.tableName || fallbackTableName;
  const { options, loading } = useFilterOptionsLoader(
    filter.field,
    dataSourceId ? String(dataSourceId) : undefined,
    fetchOptions,
    runtimeFilters,
    {
      tableName: tableName ? String(tableName) : undefined,
      id: filter.id || filter.field,
      staticOptions: Array.isArray(filter.options)
        ? filter.options.map((o: string | { label?: string; value?: string }) =>
            typeof o === 'string'
              ? { label: o, value: o }
              : { label: String(o.label ?? o.value ?? ''), value: String(o.value ?? o.label ?? '') },
          )
        : undefined,
      enabled: Boolean(dataSourceId && fetchOptions),
    },
  );
  const [draft, setDraft] = useState('');

  const useTags = options.length === 0 && !loading;
  const emptyText = dataSourceId ? 'No values — type to add custom' : 'Configure a data source on this filter';

  const add = (raw: string) => {
    const next = raw.trim();
    if (!next || valueAsArray.includes(next)) return;
    onChange([...valueAsArray, next]);
  };

  return (
    <AicserUi>
      <div className="flex min-h-8 w-full flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent px-1.5 py-1 dark:bg-input/30">
        {valueAsArray.map((v) => (
          <Badge key={v} variant="secondary" className="gap-0.5">
            {options.find((o) => o.value === v)?.label ?? v}
            <button
              type="button"
              className="text-muted-foreground"
              aria-label={v}
              onClick={() => onChange(valueAsArray.filter((x) => x !== v))}
            >
              <X className="size-3" />
            </button>
          </Badge>
        ))}
        {useTags ? (
          <input
            className="h-6 min-w-[6rem] flex-1 border-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            placeholder={valueAsArray.length ? '' : 'All'}
            value={draft}
            aria-label={uiText("All")}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft.trim()) {
                add(draft);
                setDraft('');
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                add(draft);
                setDraft('');
              } else if (e.key === 'Backspace' && !draft && valueAsArray.length) {
                onChange(valueAsArray.slice(0, -1));
              }
            }}
          />
        ) : (
          <div className="min-w-[8rem] flex-1">
            <Combobox
              size="sm"
              className="border-0"
              value=""
              disabled={loading}
              placeholder={uiText("All")}
              searchPlaceholder="All"
              emptyText={loading ? '…' : emptyText}
              options={options.filter((o) => !valueAsArray.includes(o.value))}
              onChange={(v) => add(v)}
            />
          </div>
        )}
        {loading ? <Spinner /> : null}
        {valueAsArray.length ? (
          <Button type="button" variant="ghost" size="icon-xs" aria-label={uiText("Clear")} onClick={() => onChange([])}>
            <X />
          </Button>
        ) : null}
      </div>
    </AicserUi>
  );
}

export default PageFilterValueSelect;
