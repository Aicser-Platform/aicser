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
  style?: React.CSSProperties;
};

export function FilterTableSelect({ dataSourceId, value, onChange, style }: Props) {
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
  if (!isLoading && tables.length === 0) return null;

  return (
    <AicserUi>
      <div className="inline-flex items-center gap-1" style={{ width: 130, ...style }}>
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
    </AicserUi>
  );
}
