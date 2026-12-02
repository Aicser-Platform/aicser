'use client';

import React, { useEffect, useMemo } from 'react';
import { CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Field, FieldLabel } from '@/components/aicser-ui/field';
import { AicserUi } from '@/components/aicser-ui/scope';
import { useDataSources, useDataSourceSchema } from '@/hooks/useDataSources';
import { guessCoordinateColumns, type PointSetSpec } from '@/services/spatialService';

export type PointSetDraft = Partial<PointSetSpec>;

/**
 * Pick where a set of places comes from: a data source, one of its tables, and the columns with
 * each place's position (guessed from their names), name and value.
 */
export function PointSetPicker({
  value,
  onChange,
  valueLabel,
}: {
  value: PointSetDraft;
  onChange: (next: PointSetDraft) => void;
  /** e.g. "Value to add up (optional)", or null to hide the value column. */
  valueLabel?: string | null;
}) {
  const t = useTranslations('spatial');
  const { dataSources, isLoading } = useDataSources();
  const { schema, isLoading: schemaLoading } = useDataSourceSchema(value.data_source_id || null);

  const tables = useMemo(
    () => (schema?.tables ?? []).map((tb) => ({ ...tb, full: tb.schema ? `${tb.schema}.${tb.name}` : tb.name })),
    [schema],
  );
  const table = tables.find((tb) => tb.full === value.table);
  const columns = table?.columns ?? [];
  const numericColumns = columns.filter((c) => /int|float|double|decimal|numeric|real|number|bigint/i.test(c.type || ''));

  // Pick the only table, then guess the coordinate columns, so most people just confirm.
  useEffect(() => {
    if (value.data_source_id && !value.table && tables.length === 1) {
      onChange({ ...value, table: tables[0].full });
    }
  }, [value, tables, onChange]);
  useEffect(() => {
    if (table && (!value.lat || !value.lon)) {
      const guess = guessCoordinateColumns(columns);
      // A readable name for each place (store, branch, customer…) when one is obvious.
      const label = value.label ?? columns.find((c) => /(^|_)(name|store|site|branch|shop|outlet|customer|title|label)s?$/i.test(c.name))?.name;
      if (guess.lat || guess.lon) onChange({ ...value, lat: value.lat || guess.lat, lon: value.lon || guess.lon, label: label ?? null });
    }
  }, [table, columns, value, onChange]);

  const columnOptions = columns.map((c) => ({ value: c.name, label: c.name }));
  const optionalColumns = [{ value: '', label: t('optional') }, ...columnOptions];
  const found = Boolean(value.lat && value.lon);

  return (
    <AicserUi>
      <div className="flex w-full flex-col gap-2">
        <Field>
          <FieldLabel>{t('source')}</FieldLabel>
          <Combobox
            className="w-full"
            disabled={isLoading}
            placeholder={t('source_placeholder')}
            value={value.data_source_id || undefined}
            options={dataSources.map((d) => ({ value: String(d.id), label: d.name }))}
            onChange={(id) => onChange({ data_source_id: id })}
          />
        </Field>
        {value.data_source_id && tables.length > 1 ? (
          <Field>
            <FieldLabel>{t('table')}</FieldLabel>
            <Combobox
              className="w-full"
              disabled={schemaLoading}
              value={value.table || undefined}
              options={tables.map((tb) => ({ value: tb.full, label: tb.full }))}
              onChange={(tb) => onChange({ data_source_id: value.data_source_id, table: tb })}
            />
          </Field>
        ) : null}
        {table ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Combobox
                className="w-full"
                aria-label={t('latitude')}
                placeholder={t('latitude')}
                value={value.lat || undefined}
                options={columnOptions}
                onChange={(lat) => onChange({ ...value, lat })}
              />
              <Combobox
                className="w-full"
                aria-label={t('longitude')}
                placeholder={t('longitude')}
                value={value.lon || undefined}
                options={columnOptions}
                onChange={(lon) => onChange({ ...value, lon })}
              />
            </div>
            <p className={`m-0 flex items-center gap-1 text-xs ${found ? 'text-primary' : 'text-muted-foreground'}`}>
              {found ? <CircleCheck className="size-3" /> : null} {found ? t('position_found') : t('position_missing')}
            </p>
            <Field>
              <FieldLabel>{t('name_column')}</FieldLabel>
              <Combobox
                className="w-full"
                placeholder={t('optional')}
                value={value.label || ''}
                options={optionalColumns}
                onChange={(label) => onChange({ ...value, label: label || null })}
              />
            </Field>
            {valueLabel ? (
              <Field>
                <FieldLabel>{valueLabel}</FieldLabel>
                <Combobox
                  className="w-full"
                  placeholder={t('optional')}
                  value={value.measure || ''}
                  options={[{ value: '', label: t('optional') }, ...numericColumns.map((c) => ({ value: c.name, label: c.name }))]}
                  onChange={(measure) => onChange({ ...value, measure: measure || null })}
                />
              </Field>
            ) : null}
          </>
        ) : null}
      </div>
    </AicserUi>
  );
}

export function isComplete(p: PointSetDraft): p is PointSetSpec {
  return Boolean(p.data_source_id && p.table && p.lat && p.lon);
}
