'use client';

import React from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { AicserUi } from '@/components/aicser-ui/scope';
import { type DataModelRelationship } from '@/api/dataModel';
import { useRelationships } from '@/hooks/useDataModelRelationships';
import { useDataSourceSchema } from '@/hooks/useDataSources';

export type JoinOnSpec = { left: string; right: string };

export type JoinSpec = {
  table: string;
  alias?: string;
  on: JoinOnSpec | string;
  type: string;
  relationshipId?: string;
  modelJoin?: boolean;
};

type Props = {
  dataSourceId?: string;
  baseTable?: string;
  joins?: JoinSpec[];
  onChange: (joins: JoinSpec[]) => void;
  /** Open Studio Data Modeling so authors can link tables without leaving the story. */
  onOpenDataModeling?: () => void;
};

function joinKey(join: JoinSpec): string {
  if (join.on && typeof join.on === 'object') {
    return `${join.on.left}-${join.on.right}`;
  }
  if (typeof join.on === 'string') {
    return join.on.replace(/\s+/g, '');
  }
  return `${join.table}`;
}

function normalizeJoin(join: JoinSpec): JoinSpec {
  if (join.on && typeof join.on === 'object') {
    return join;
  }
  if (typeof join.on === 'string' && join.on.includes('=')) {
    const [left, right] = join.on.split('=').map((s) => s.trim());
    if (left && right) {
      return { ...join, on: { left, right } };
    }
  }
  return join;
}

function bareTableName(table?: string): string {
  if (!table) return '';
  return table.split('.').pop()?.trim() || table.trim();
}

function buildJoinForBase(r: DataModelRelationship, baseTable?: string): JoinSpec {
  const base = bareTableName(baseTable);
  const fromTable = bareTableName(r.from_table);
  const toTable = bareTableName(r.to_table);
  const isReverse = base === toTable;
  const table = isReverse ? fromTable : toTable;

  return {
    table,
    alias: table,
    type: (r.join_type || 'LEFT').toUpperCase(),
    relationshipId: r.id,
    modelJoin: true,
    on: {
      left: `${fromTable}.${r.from_column}`,
      right: `${toTable}.${r.to_column}`,
    },
  };
}

export function RelatedJoinsPicker({
  dataSourceId,
  baseTable,
  joins = [],
  onChange,
  onOpenDataModeling,
}: Props) {
  const t = useTranslations('dashboards');
  const { data: relationships = [] } = useRelationships(dataSourceId);
  const { schema } = useDataSourceSchema(dataSourceId ?? null);
  const tableCount = Array.isArray(schema?.tables) ? schema.tables.length : 0;
  const multiTable = tableCount > 1;

  if (!dataSourceId) return null;

  if (relationships.length === 0) {
    if (!multiTable) return null;
    return (
      <AicserUi>
        <Alert className="mt-2" variant="info" title={t('joins_need_model_title')}>
          <div className="flex flex-col gap-2">
            <span>{t('joins_need_model_body')}</span>
            {onOpenDataModeling ? (
              <Button variant="link" size="sm" className="self-start px-0" onClick={onOpenDataModeling}>
                {t('joins_open_modeling')}
              </Button>
            ) : null}
          </div>
        </Alert>
      </AicserUi>
    );
  }

  const base = bareTableName(baseTable);
  const options = relationships
    .filter((r) => {
      if (!base) return true;
      return bareTableName(r.from_table) === base || bareTableName(r.to_table) === base;
    })
    .map((r) => {
      const key = `${r.from_table}.${r.from_column}-${r.to_table}.${r.to_column}`;
      const join = buildJoinForBase(r, baseTable);
      const relatedTable = join.table;
      return {
        value: key,
        label: `${relatedTable} (${r.from_column} → ${r.to_column})`,
        join,
      };
    });

  if (options.length === 0) {
    return <p className="mt-2 block text-xs text-muted-foreground">{t('joins_none_for_table')}</p>;
  }

  const normalizedJoins = joins.map(normalizeJoin);
  const selectedKeys = normalizedJoins.map(joinKey);

  const apply = (keys: string[]) => {
    onChange(options.filter((o) => keys.includes(o.value)).map((o) => o.join));
  };

  return (
    <AicserUi>
      <div className="mt-2">
        <p className="mb-1 block text-xs text-muted-foreground">{t('related_tables')}</p>
        <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-input px-1.5 py-1">
          {selectedKeys.map((key) => (
            <Badge key={key} variant="secondary" className="gap-0.5">
              {options.find((o) => o.value === key)?.label ?? key}
              <button type="button" aria-label={key} onClick={() => apply(selectedKeys.filter((k) => k !== key))}>
                <X className="size-3" />
              </button>
            </Badge>
          ))}
          <div className="min-w-[8rem] flex-1">
            <Combobox
              size="sm"
              className="border-0"
              value=""
              placeholder={t('select_related_tables')}
              searchPlaceholder={t('select_related_tables')}
              options={options.filter((o) => !selectedKeys.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))}
              onChange={(key) => apply([...selectedKeys, key])}
            />
          </div>
        </div>
      </div>
    </AicserUi>
  );
}

export default RelatedJoinsPicker;
