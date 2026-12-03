'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Check, Eye, EyeOff, Search, Wand2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createRecipe, getSourceOverview } from '@/api/prep';
import { useWorkspace } from '@/lib/desktop/workspace';
import { notify as message } from '@/lib/ui/notify';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useDataSource, useDataSourceSchema, dataSourceKeys } from '@/hooks/useDataSources';
import { updateDataSourceBusinessMetadata } from '@/api/dataSources';
import { COLUMN_ROLES, ROLE_COLOR, columnEntry, roleFor, type ColumnRole } from '@/constants/columnRoles';
import { enhancedDataService } from '@/services/enhancedDataService';
import { LakehouseComputeSourceNotice } from '@/components/data/LakehouseComputeSourceNotice';
import { isLakehouseComputeDataSource } from '@/utils/lakehouseComputeSource';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import {
  normalizeType,
  friendlyName,
  fieldKey,
  getBusinessMetadata,
  normalizeSchemaTables,
  buildTableRef,
  type SchemaFieldColumn,
  type SchemaFieldTable,
} from '@/utils/schemaFieldHelpers';

type PreviewState = {
  status: 'idle' | 'loading' | 'success' | 'error';
  rows?: Record<string, unknown>[];
  columns?: string[];
  error?: string;
};

const PREVIEW_ROW_LIMIT = 20;

const ROLE_BADGE: Record<string, string> = {
  green: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  cyan: 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300',
  blue: 'bg-sky-500/15 text-sky-800 dark:text-sky-300',
  purple: 'bg-violet-500/15 text-violet-800 dark:text-violet-300',
  default: '',
};

export const DataSourceSchemaTab: React.FC<{ dataSourceId: string }> = ({ dataSourceId }) => {
  const t = useTranslations('data_source_detail');
  const { dataSource } = useDataSource(dataSourceId);
  const { schema, isLoading } = useDataSourceSchema(dataSourceId);
  const businessMetadata = useMemo(() => getBusinessMetadata(schema), [schema]);
  const tables = useMemo(() => normalizeSchemaTables(schema), [schema]);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [expandedTableId, setExpandedTableId] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, PreviewState>>({});
  const [descDrafts, setDescDrafts] = useState<Record<string, string>>({});
  const [savingDescKey, setSavingDescKey] = useState<string | null>(null);
  const [savingRoleKey, setSavingRoleKey] = useState<string | null>(null);
  const tr = useTranslations('column_roles');
  const router = useRouter();
  const { project } = useWorkspace();
  const [preparing, setPreparing] = useState<string | null>(null);
  // Open the table's recipe in Prepare (the one Prepare lists for it), starting one when there is none yet.
  const openInPrepare = async (table: string) => {
    setPreparing(table);
    try {
      const projectId = project?.id ?? null;
      const overview = await getSourceOverview(dataSourceId, projectId);
      const existing = overview.tables.find((row) => row.name === table)?.recipe;
      const recipe =
        existing ??
        (await createRecipe({ name: `${table} (clean)`, data_source_id: dataSourceId, table, project_id: projectId }));
      router.push(`/prepare/${encodeURIComponent(recipe.id)}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
      setPreparing(null);
    }
  };

  const saveColumnRole = async (key: string, role: ColumnRole) => {
    setSavingRoleKey(key);
    try {
      await updateDataSourceBusinessMetadata(dataSourceId, { column_roles: { ...(businessMetadata.column_roles || {}), [key]: role } });
      await queryClient.invalidateQueries({ queryKey: dataSourceKeys.schema(dataSourceId) });
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingRoleKey(null);
    }
  };

  const saveColumnDescription = async (key: string, value: string) => {
    const trimmed = value.trim();
    const current = businessMetadata.column_descriptions?.[key] || '';
    if (trimmed === current) {
      setDescDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    setSavingDescKey(key);
    try {
      const merged = { ...(businessMetadata.column_descriptions || {}), [key]: trimmed };
      await updateDataSourceBusinessMetadata(dataSourceId, { column_descriptions: merged });
      await queryClient.invalidateQueries({ queryKey: dataSourceKeys.schema(dataSourceId) });
      setDescDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('description_save_failed'));
    } finally {
      setSavingDescKey(null);
    }
  };

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(search.trim().toLowerCase()), 250);
    return () => window.clearTimeout(id);
  }, [search]);

  const visibleTables = useMemo(() => {
    if (!debouncedSearch) return tables;
    return tables.filter((table) => {
      const haystack = `${table.id} ${table.name} ${friendlyName(table.name)}`.toLowerCase();
      return haystack.includes(debouncedSearch);
    });
  }, [tables, debouncedSearch]);

  const runPreview = async (table: SchemaFieldTable) => {
    setPreviews((prev) => ({ ...prev, [table.id]: { status: 'loading' } }));
    try {
      const ref = buildTableRef(table, dataSource?.type);
      const sql = `SELECT * FROM ${ref} LIMIT ${PREVIEW_ROW_LIMIT}`;
      const result = await enhancedDataService.executeMultiEngineQuery(sql, dataSourceId);
      if (!result.success) {
        setPreviews((prev) => ({
          ...prev,
          [table.id]: { status: 'error', error: result.error || t('preview_data_error') },
        }));
        return;
      }
      const rows = Array.isArray(result.data) ? (result.data as Record<string, unknown>[]) : [];
      const columns =
        Array.isArray(result.columns) && result.columns.length > 0
          ? result.columns
          : Object.keys(rows[0] || {});
      setPreviews((prev) => ({ ...prev, [table.id]: { status: 'success', rows, columns } }));
    } catch (err) {
      setPreviews((prev) => ({
        ...prev,
        [table.id]: { status: 'error', error: err instanceof Error ? err.message : t('preview_data_error') },
      }));
    }
  };

  const togglePreview = (table: SchemaFieldTable) => {
    if (expandedTableId === table.id) {
      setExpandedTableId(null);
      return;
    }
    setExpandedTableId(table.id);
    const existing = previews[table.id];
    if (!existing || existing.status === 'error') {
      void runPreview(table);
    }
  };

  const invalidateSchema = () => {
    void queryClient.invalidateQueries({ queryKey: dataSourceKeys.schema(dataSourceId) });
    void queryClient.invalidateQueries({ queryKey: dataSourceKeys.detail(dataSourceId) });
  };

  if (!isLoading && tables.length === 0) {
    if (isLakehouseComputeDataSource(dataSource)) {
      return (
        <LakehouseComputeSourceNotice
          dataSource={dataSource}
          tableCount={0}
          variant="empty"
          onSchemaRefresh={invalidateSchema}
        />
      );
    }
    return (
      <AicserUi>
        <Empty title={t('schema_unavailable')} />
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <LakehouseComputeSourceNotice
        dataSource={dataSource}
        tableCount={tables.length}
        onSchemaRefresh={invalidateSchema}
      />
      {tables.length > 0 ? (
        <div className="relative mb-4 max-w-[360px]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            className="pl-8 pr-8"
            placeholder={t('schema_search_placeholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t('schema_search_placeholder')}
          />
          {search ? (
            <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground" onClick={() => setSearch('')} aria-label={t('schema_search_placeholder')}>
              <X className="size-4" />
            </button>
          ) : null}
        </div>
      ) : null}

      {!isLoading && tables.length > 0 && visibleTables.length === 0 ? (
        <Empty title={t('schema_no_match')} />
      ) : null}

      {visibleTables.map((table) => {
        const preview = previews[table.id];
        const isExpanded = expandedTableId === table.id;
        return (
          <Card key={table.id} className="mb-4">
            <CardContent>
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="font-medium">{table.id}</span>
                <span className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => togglePreview(table)}>
                    {isExpanded ? <EyeOff /> : <Eye />}
                    {isExpanded ? t('preview_data_hide_action') : t('preview_data_action')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={preparing !== null}
                    onClick={() => void openInPrepare(table.id)}
                  >
                    {preparing === table.id ? <Spinner /> : <Wand2 />}
                    {t('prepare_action')}
                  </Button>
                </span>
              </div>
              {isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('schema_column_name')}</TableHead>
                      <TableHead className="w-[190px]">{t('schema_column_role')}</TableHead>
                      <TableHead className="w-[280px]">{t('schema_column_description')}</TableHead>
                      <TableHead>{t('schema_column_type')}</TableHead>
                      <TableHead>{t('schema_column_nullable')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {table.columns.map((column: SchemaFieldColumn) => {
                      const display = friendlyName(column.name);
                      const raw = String(column.name || '').trim();
                      const { role, set } = roleFor(businessMetadata, table.id, column.name, column.type);
                      const key = fieldKey(table, column);
                      const persisted = columnEntry(businessMetadata.column_descriptions, table.id, column.name) || '';
                      const value = key in descDrafts ? descDrafts[key] : persisted;
                      const isSaving = savingDescKey === key;
                      const roleColor = ROLE_COLOR[role];
                      return (
                        <TableRow key={column.name}>
                          <TableCell>
                            {!raw ? '—' : display === raw ? (
                              <span className="font-medium">{display}</span>
                            ) : (
                              <>
                                <div className="font-medium">{display}</div>
                                <span className="text-xs text-muted-foreground">{raw}</span>
                              </>
                            )}
                          </TableCell>
                          <TableCell>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="inline-flex items-center gap-1">
                                  <NativeSelect
                                    size="sm"
                                    className={set ? 'w-40' : 'w-40 italic'}
                                    value={role}
                                    disabled={savingRoleKey === key}
                                    aria-label={tr('role')}
                                    onChange={(event) => void saveColumnRole(key, event.target.value as ColumnRole)}
                                  >
                                    {COLUMN_ROLES.map((r) => (
                                      <NativeSelectOption key={r} value={r}>{tr(`role_${r}`)}</NativeSelectOption>
                                    ))}
                                  </NativeSelect>
                                  {savingRoleKey === key ? <Spinner /> : (
                                    <Badge variant="outline" className={ROLE_BADGE[roleColor] || ''}>{tr(`role_${role}`)}</Badge>
                                  )}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>{set ? tr('set_by_people') : tr('suggested')}</TooltipContent>
                            </Tooltip>
                          </TableCell>
                          <TableCell>
                            <span className="flex items-center gap-1">
                              <Input
                                value={value}
                                placeholder={t('schema_column_description_placeholder')}
                                disabled={isSaving}
                                onChange={(e) => setDescDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                                onBlur={(e) => void saveColumnDescription(key, e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                              />
                              {isSaving ? <Spinner /> : value.trim() && value.trim() !== persisted ? <Check className="size-3.5 text-muted-foreground" aria-hidden /> : null}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span><Badge variant="outline">{normalizeType(column.type)}</Badge></span>
                              </TooltipTrigger>
                              <TooltipContent>{column.type}</TooltipContent>
                            </Tooltip>
                          </TableCell>
                          <TableCell>
                            <span className="text-muted-foreground">{column.nullable === false ? t('schema_required') : '—'}</span>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}

              {isExpanded ? (
                <div className="mt-3">
                  {!preview || preview.status === 'loading' ? (
                    <p className="py-4 text-center text-muted-foreground">{t('preview_data_loading')}</p>
                  ) : preview.status === 'error' ? (
                    <Alert variant="destructive" title={preview.error || t('preview_data_error')} />
                  ) : preview.rows && preview.rows.length > 0 ? (
                    <div className="aiser-themed-scrollbar max-h-80 overflow-auto rounded border bg-card p-2">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            {(preview.columns || []).map((col) => <TableHead key={col}>{col}</TableHead>)}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {preview.rows.map((row, idx) => (
                            <TableRow key={idx}>
                              {(preview.columns || []).map((col) => (
                                <TableCell key={col}>
                                  {row[col] === null || row[col] === undefined ? (
                                    <span className="text-muted-foreground">—</span>
                                  ) : (
                                    String(row[col])
                                  )}
                                </TableCell>
                              ))}
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {t('preview_data_rows_shown', { rows: preview.rows.length })}
                      </p>
                    </div>
                  ) : (
                    <Empty title={t('preview_data_empty')} />
                  )}
                </div>
              ) : null}
            </CardContent>
          </Card>
        );
      })}
    </AicserUi>
  );
};

export default DataSourceSchemaTab;
