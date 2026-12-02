'use client';

import React, { useState } from 'react';
import type { DataSource as ContextDataSource, SchemaInfo as ContextSchemaInfo } from '@/stores/useDataSourceStore';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import SchemaExplorerTree from './SchemaExplorerTree';
import { CalcFieldsPanel } from './CalcFieldsPanel';
import type { CalcField } from '@/api/calcFields';
import { columnOptionsFromSchema } from './calcFieldColumns';

type Props = {
  dataSource: ContextDataSource;
  schema: ContextSchemaInfo;
  filterText?: string;
  compact?: boolean;
  canEditCalcFields?: boolean;
  onTableClick?: (tableName: string, schemaName: string, dataSource: ContextDataSource) => void;
  onColumnClick?: (tableName: string, columnName: string, schemaName: string, dataSource: ContextDataSource) => void;
  onCalcFieldInsert?: (field: CalcField) => void;
};

export function SchemaExplorerWithTabs({
  dataSource,
  schema,
  filterText = '',
  compact = true,
  canEditCalcFields = true,
  onTableClick,
  onColumnClick,
  onCalcFieldInsert,
}: Props) {
  const t = useTranslations('schema_explorer');
  const [tab, setTab] = useState('tables');
  const columnOptions = columnOptionsFromSchema(schema);

  return (
    <AicserUi>
      <Tabs value={tab} onValueChange={setTab} className="schema-explorer-tabs">
        <TabsList className="h-7">
          <TabsTrigger value="tables">{t('tab_tables')}</TabsTrigger>
          <TabsTrigger value="calc">{t('tab_calc')}</TabsTrigger>
        </TabsList>
        <TabsContent value="tables">
          <SchemaExplorerTree
            dataSource={dataSource}
            schema={schema}
            filterText={filterText}
            compact={compact}
            onTableClick={onTableClick}
            onColumnClick={onColumnClick}
          />
        </TabsContent>
        <TabsContent value="calc">
          <CalcFieldsPanel
            dataSourceId={dataSource.id}
            canEdit={canEditCalcFields}
            columnOptions={columnOptions}
            onInsert={onCalcFieldInsert}
          />
        </TabsContent>
      </Tabs>
    </AicserUi>
  );
}
