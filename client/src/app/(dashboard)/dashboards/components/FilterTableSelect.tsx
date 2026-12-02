'use client';

import React, { useEffect, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useDataSourceSchema } from '@/hooks/useDataSources';

type Props = {
  dataSourceId?: string;
  value?: string;
  onChange: (tableName?: string) => void;
  /** Shown above the picker. */
  label?: string;
};

export function FilterTableSelect({ dataSourceId, value, onChange, label }: Props) {
  const t = useTranslations('dashboards');
  const { schema, isLoading } = useDataSourceSchema(dataSourceId || null);

  const tables = useMemo(() => {
    const raw = schema?.tables || [];
    return raw
      .map((tbl) => {
        const name = typeof tbl === 'string' ? tbl : (tbl as { name?: string }).name;
        return name ? { value: name, label: name } : null;
      })
      .filter(Boolean) as { value: string; label: string }[];
  }, [schema]);

  useEffect(() => {
    if (!dataSourceId || value || tables.length !== 1) return;
    onChange(tables[0].value);
  }, [dataSourceId, value, tables, onChange]);

  if (!dataSourceId) return null;
  // One table is already chosen (above): nothing to pick.
  if (!isLoading && tables.length <= 1) return null;

  return (
    <AicserUi>
      <div className="flex min-w-0 flex-col gap-1.5">
        {label ? <span className="text-xs font-medium text-muted-foreground">{label}</span> : null}
      <div className="flex items-center gap-1">
        <NativeSelect
          aria-label={t('table')}
          className="w-full"
          disabled={isLoading}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || undefined)}
        >
          <NativeSelectOption value="">{t('table')}</NativeSelectOption>
          {tables.map((tbl) => (
            <NativeSelectOption key={tbl.value} value={tbl.value}>{tbl.label}</NativeSelectOption>
          ))}
        </NativeSelect>
        {isLoading ? <Spinner className="size-3.5" /> : null}
      </div>
      </div>
    </AicserUi>
  );
}
