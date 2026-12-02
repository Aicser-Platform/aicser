'use client';

import React, { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { AicserUi } from '@/components/aicser-ui/scope';

type ColumnOption = { label: string; value: string };

type Props = {
  columns: ColumnOption[];
  visibleKeys?: string[];
  onChange: (keys: string[]) => void;
};

/** Pick which table columns appear in the widget. */
export function TableColumnManager({ columns, visibleKeys, onChange }: Props) {
  const t = useTranslations('properties_panel');
  const selected = useMemo(() => {
    if (visibleKeys?.length) return new Set(visibleKeys);
    return new Set(columns.map((c) => c.value));
  }, [columns, visibleKeys]);

  if (!columns.length) return null;

  const toggle = (key: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(key);
    else next.delete(key);
    onChange([...next]);
  };

  return (
    <AicserUi>
      <div className="table-column-manager">
        <p className="mb-2 block text-xs text-muted-foreground">{t('table_columns_hint')}</p>
        <div className="table-column-manager-list">
          {columns.map((col) => (
            <label key={col.value} className="table-column-manager-row">
              <Checkbox
                checked={selected.has(col.value)}
                onCheckedChange={(checked) => toggle(col.value, checked === true)}
                aria-label={col.label}
              />
              <span>{col.label}</span>
            </label>
          ))}
        </div>
      </div>
    </AicserUi>
  );
}

export default TableColumnManager;
