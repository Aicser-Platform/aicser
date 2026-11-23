'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Info, Table2 } from 'lucide-react';
import type { DataSource as ContextDataSource, SchemaInfo as ContextSchemaInfo } from '@/stores/useDataSourceStore';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { abbreviateSqlType, ColumnTypeIcon } from './columnTypeMeta';

interface SchemaExplorerTreeProps {
  dataSource: ContextDataSource;
  schema: ContextSchemaInfo;
  filterText?: string;
  onTableClick?: (tableName: string, schemaName: string, dataSource: ContextDataSource) => void;
  onColumnClick?: (tableName: string, columnName: string, schemaName: string, dataSource: ContextDataSource) => void;
  /** @deprecated use filterText; compact hides tags only */
  compact?: boolean;
  /** Show SQL type labels next to column names. Off for business users; the type stays in the hover. */
  showTypes?: boolean;
}

type TreeNode = {
  key: string;
  title: React.ReactNode;
  children?: TreeNode[];
  isLeaf?: boolean;
};

function columnMetaTooltip(
  col: { type?: string; primary_key?: boolean; unique?: boolean; foreign_key?: string; nullable?: boolean; default?: unknown },
  t: (key: string, values?: Record<string, string>) => string
): string {
  const parts: string[] = [];
  if (col.type) parts.push(col.type);
  if (col.primary_key) parts.push(t('pk'));
  if (col.unique) parts.push(t('unique'));
  if (col.foreign_key) parts.push(`${t('fk')}: ${col.foreign_key}`);
  if (col.nullable === false) parts.push(t('not_null'));
  if (col.default != null) parts.push(t('default_value', { value: String(col.default) }));
  return parts.join(' · ');
}

function matchesFilter(text: string, filter: string): boolean {
  if (!filter.trim()) return true;
  return text.toLowerCase().includes(filter.trim().toLowerCase());
}

function ExplorerNodes({
  nodes,
  expandedKeys,
  onToggle,
}: {
  nodes: TreeNode[];
  expandedKeys: string[];
  onToggle: (key: string) => void;
}) {
  return (
    <ul className="m-0 list-none p-0">
      {nodes.map((node) => {
        const open = expandedKeys.includes(node.key);
        return (
          <li key={node.key}>
            <div className="flex items-start gap-1">
              {node.children?.length ? (
                <button type="button" className="mt-0.5 text-muted-foreground" aria-expanded={open} onClick={() => onToggle(node.key)}>
                  <ChevronRight className={`size-3.5 ${open ? 'rotate-90' : ''}`} />
                </button>
              ) : (
                <span className="w-3.5" />
              )}
              <div className="min-w-0 flex-1">{node.title}</div>
            </div>
            {node.children?.length && open ? (
              <div className="pl-4">
                <ExplorerNodes nodes={node.children} expandedKeys={expandedKeys} onToggle={onToggle} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const SchemaExplorerTree: React.FC<SchemaExplorerTreeProps> = ({
  dataSource,
  schema,
  filterText = '',
  onTableClick,
  onColumnClick,
  compact = true,
  showTypes = false,
}) => {
  const t = useTranslations('schema_tree');
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const autoExpandedMarkerRef = useRef<string | null>(null);
  const filter = filterText.trim().toLowerCase();

  const { treeData, allExpandableKeys } = useMemo(() => {
    const expandableKeys: string[] = [];
    if (!schema) return { treeData: [] as TreeNode[], allExpandableKeys: expandableKeys };
    if (dataSource.type === 'cube' && schema.cubes) return { treeData: [] as TreeNode[], allExpandableKeys: expandableKeys };

    const nodes: TreeNode[] = [];

    const buildColumnNode = (
      col: { name: string; type?: string; primary_key?: boolean; unique?: boolean; foreign_key?: string; nullable?: boolean; default?: unknown },
      tableName: string,
      schemaName: string,
      key: string
    ): TreeNode | null => {
      const label = `${col.name} ${col.type || ''}`;
      if (filter && !matchesFilter(label, filter)) return null;
      const tip = columnMetaTooltip(col, t);
      return {
        key,
        title: (
          <div
            className={`schema-explorer-row schema-explorer-row--column${onColumnClick ? ' schema-explorer-row--clickable' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onColumnClick?.(tableName, col.name, schemaName, dataSource);
            }}
          >
            <ColumnTypeIcon type={col.type || ''} />
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="schema-explorer-name">{col.name}</span>
              </TooltipTrigger>
              {tip ? <TooltipContent>{tip}</TooltipContent> : null}
            </Tooltip>
            {showTypes ? (
              <span className="schema-explorer-type-label">({abbreviateSqlType(col.type || '')})</span>
            ) : null}
          </div>
        ),
        isLeaf: true,
      };
    };

    const buildTableNode = (
      table: { name: string; schema?: string; columns?: unknown[]; rowCount?: number | null; description?: string },
      schemaName: string
    ): TreeNode | null => {
      const cols = (Array.isArray(table.columns) ? table.columns : []) as { name: string; type?: string }[];
      const colChildren = cols
        .map((col: { name: string; type?: string }) =>
          buildColumnNode(col, table.name, schemaName, `${dataSource.id}_${schemaName}_${table.name}_${col.name}`)
        )
        .filter(Boolean) as TreeNode[];

      const tableMatches = matchesFilter(table.name, filter) || colChildren.length > 0;
      if (!tableMatches) return null;

      const tableKey = `${dataSource.id}_${schemaName}_${table.name}`;
      if (colChildren.length > 0) expandableKeys.push(tableKey);
      return {
        key: tableKey,
        title: (
          <div
            className={`schema-explorer-row schema-explorer-row--table${onTableClick ? ' schema-explorer-row--clickable' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onTableClick?.(table.name, schemaName, dataSource);
            }}
          >
            <Table2 className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="schema-explorer-name" title={table.name}>
              {table.name}
            </span>
            {table.description ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                </TooltipTrigger>
                <TooltipContent>{table.description}</TooltipContent>
              </Tooltip>
            ) : null}
            {table.rowCount != null ? (
              <span className="schema-explorer-meta" title={`${table.rowCount} rows`}>
                {table.rowCount}
              </span>
            ) : null}
          </div>
        ),
        children: colChildren.length > 0 ? colChildren : undefined,
      };
    };

    if (
      (dataSource.type === 'database' || dataSource.type === 'sample_duckdb') &&
      (schema.schemas?.length || schema.tables?.some((tbl) => tbl.schema))
    ) {
      const schemaGroups: Record<string, ContextSchemaInfo['tables']> = {};
      schema.tables?.forEach((table) => {
        const schemaName = table.schema || 'public';
        if (!schemaGroups[schemaName]) schemaGroups[schemaName] = [];
        schemaGroups[schemaName]!.push(table);
      });

      Object.entries(schemaGroups).forEach(([schemaName, tables]) => {
        if (!tables) return;
        const tableChildren = tables
          .map((table) => buildTableNode(table, schemaName))
          .filter(Boolean) as TreeNode[];

        const views = ((schema as { views?: Array<{ schema?: string; name: string; columns?: unknown[] }> }).views || []).filter((v) => (v.schema || 'public') === schemaName);
        const viewChildren = views
          .map((view) => buildTableNode({ ...view, columns: view.columns || [] }, schemaName))
          .filter(Boolean) as TreeNode[];

        const allChildren = [...tableChildren, ...viewChildren];
        if (filter && allChildren.length === 0 && !matchesFilter(schemaName, filter)) return;

        const schemaKey = `${dataSource.id}_${schemaName}`;
        expandableKeys.push(schemaKey);
        nodes.push({
          key: schemaKey,
          title: (
            <div className="schema-explorer-row schema-explorer-row--schema">
              <span className="schema-explorer-name" title={schemaName}>
                {schemaName}
              </span>
              <span className="schema-explorer-meta">{tables.length}</span>
            </div>
          ),
          children: allChildren,
        });
      });
    } else if (schema.tables) {
      const tableChildren = schema.tables
        .map((table) => buildTableNode(table, table.schema || 'public'))
        .filter(Boolean) as TreeNode[];

      if (tableChildren.length > 0) {
        const tablesRootKey = `${dataSource.id}_tables`;
        expandableKeys.push(tablesRootKey);
        nodes.push({
          key: tablesRootKey,
          title: (
            <div className="schema-explorer-row schema-explorer-row--schema">
              <span className="schema-explorer-name">{t('tables_views')}</span>
              <span className="schema-explorer-meta">{tableChildren.length}</span>
            </div>
          ),
          children: tableChildren,
        });
      }
    }

    if (!compact && schema.warning) {
      nodes.push({
        key: `${dataSource.id}_warning`,
        title: <span className="schema-explorer-name">⚠️ {schema.warning}</span>,
        isLeaf: true,
      });
    }

    return { treeData: nodes, allExpandableKeys: expandableKeys };
  }, [compact, showTypes, dataSource, filter, onColumnClick, onTableClick, schema, t]);

  useEffect(() => {
    if (filter) {
      setExpandedKeys(allExpandableKeys);
      return;
    }

    const marker = `${dataSource.id}:${treeData.map((n) => n.key).join('|')}`;
    if (autoExpandedMarkerRef.current === marker || !treeData.length) return;

    const keys: string[] = [];
    const firstNode = treeData[0];
    if (firstNode?.key && firstNode.children?.some((c) => c.children?.length)) {
      keys.push(String(firstNode.key));
    }

    autoExpandedMarkerRef.current = marker;
    setExpandedKeys(keys);
  }, [filter, allExpandableKeys, treeData, dataSource.id]);

  const toggle = (key: string) => {
    setExpandedKeys((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]));
  };

  if (!treeData.length) {
    return (
      <div className="schema-explorer-empty">
        {filter ? t('no_match') : t('tables_views')}
      </div>
    );
  }

  return (
    <AicserUi>
      <div className="schema-explorer-tree">
        <ExplorerNodes nodes={treeData} expandedKeys={expandedKeys} onToggle={toggle} />
      </div>
    </AicserUi>
  );
};

export default SchemaExplorerTree;
