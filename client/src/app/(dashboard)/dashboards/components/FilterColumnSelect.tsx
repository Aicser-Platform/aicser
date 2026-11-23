'use client';

import React, { useMemo } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useDataSourceSchema } from '@/hooks/useDataSources';
import {
  getAllColumnsForDataSource,
  getColumnsForDataSource,
  type DataSourceWithSchema,
  type SchemaTable,
} from '../utils/filterSchemaColumns';

type Props = {
  dataSourceId?: string;
  tableName?: string;
  value?: string;
  onChange: (field: string, tableName?: string, columnType?: string) => void;
  style?: React.CSSProperties;
};

export function FilterColumnSelect({ dataSourceId, tableName, value, onChange, style }: Props) {
  const t = useTranslations('dashboards');
  const { schema, isLoading } = useDataSourceSchema(dataSourceId || null);

  const { options, tableByField, typeByField } = useMemo(() => {
    if (!dataSourceId) {
      return { options: [], tableByField: new Map<string, string>(), typeByField: new Map<string, string>() };
    }
    const dsList: DataSourceWithSchema[] = schema
      ? [{ id: dataSourceId, schema: schema as { tables?: SchemaTable[] } }]
      : [];
    const tableByField = new Map<string, string>();
    const typeByField = new Map<string, string>();

    if (tableName) {
      const cols = getColumnsForDataSource(dsList, dataSourceId, tableName);
      cols.forEach((c) => {
        tableByField.set(c.value, tableName);
        if (c.type) typeByField.set(c.value, c.type);
      });
      return { options: cols, tableByField, typeByField };
    }

    const all = getAllColumnsForDataSource(dsList, dataSourceId);
    all.forEach((c) => {
      if (c.tableName) tableByField.set(c.value, c.tableName);
      if (c.type) typeByField.set(c.value, c.type);
    });
    return { options: all, tableByField, typeByField };
  }, [dataSourceId, tableName, schema]);

  const selectOptions = useMemo(() => {
    const base = options.map((o) => ({ value: o.value, label: o.label, disabled: false }));
    if (value && !base.some((c) => c.value === value)) {
      // The saved field no longer exists in the resolved schema (e.g. a
      // column was dropped/renamed) - re-inject it so the picker doesn't
      // silently blank out the user's selection, but mark and disable it so
      // it reads as broken rather than a normal, still-valid choice. Once
      // the schema finishes loading, this always means genuinely stale;
      // while still loading, the real option just hasn't arrived yet.
      const label = isLoading ? value : `${value} — ${t('filter_field_stale')}`;
      return [{ label, value, disabled: !isLoading }, ...base];
    }
    return base;
  }, [options, value, isLoading, t]);

  const disabled = !dataSourceId;
  const emptyHint = !dataSourceId
    ? t('filter_pick_source_first')
    : t('filter_columns_empty');

  return (
    <AicserUi>
      <div className="inline-flex items-center gap-1" style={{ width: 160, ...style }}>
        <Combobox
          className="min-w-0 flex-1"
          size="sm"
          aria-label={t('filter_field_placeholder')}
          placeholder={t('filter_field_placeholder')}
          emptyText={isLoading ? '…' : emptyHint}
          disabled={disabled || isLoading}
          value={value || null}
          options={selectOptions}
          onChange={(v) => {
            if (!v) {
              onChange('');
              return;
            }
            onChange(v, tableByField.get(v) || tableName, typeByField.get(v));
          }}
        />
        {isLoading ? <Spinner className="size-3.5 shrink-0" /> : null}
        {value ? (
          <Button variant="ghost" size="icon-xs" aria-label="Clear" disabled={disabled} onClick={() => onChange('')}>
            <X />
          </Button>
        ) : null}
      </div>
    </AicserUi>
  );
}
