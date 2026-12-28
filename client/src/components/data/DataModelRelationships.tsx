'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { useDataSourceSchema } from '@/hooks/useDataSources';
import {
  createRelationship,
  deleteRelationship,
  listRelationships,
  updateRelationship,
  type DataModelRelationship,
} from '@/api/dataModel';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Field, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { UiText } from '@/lib/i18n/uiText';
import { SuggestJoinsDialog } from '@/components/data/SuggestJoinsDialog';

type ModelColumn = {
  name: string;
  type: string;
};

type ModelTable = {
  name: string;
  columns: ModelColumn[];
};

type Props = {
  dataSourceId: string;
  compact?: boolean;
  /** When set, skips fetch and renders these rows (e.g. merged cross-source joins). */
  relationships?: DataModelRelationship[];
  sourceLabelById?: Record<string, string>;
  onChanged?: () => void;
};

type AddForm = {
  from_table: string;
  from_column: string;
  to_table: string;
  to_column: string;
  join_type: string;
  cardinality: string;
  cross_filter_direction: string;
};

const EMPTY_ADD: AddForm = {
  from_table: '',
  from_column: '',
  to_table: '',
  to_column: '',
  join_type: 'LEFT',
  cardinality: 'one_to_many',
  cross_filter_direction: 'single',
};

type EditForm = {
  join_type: string;
  cardinality: string;
  cross_filter_direction: string;
  assume_integrity: boolean;
  is_active: boolean;
};

export function DataModelRelationships({
  dataSourceId,
  compact = false,
  relationships: relationshipsProp,
  sourceLabelById = {},
  onChanged,
}: Props) {
  const t = useTranslations('dashboards');
  const tc = useTranslations('common');
  const { schema, isLoading: schemaLoading } = useDataSourceSchema(dataSourceId);
  const [rows, setRows] = useState<DataModelRelationship[]>([]);
  const [loading, setLoading] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editRow, setEditRow] = useState<DataModelRelationship | null>(null);
  const [addForm, setAddForm] = useState<AddForm>(EMPTY_ADD);
  const [editForm, setEditForm] = useState<EditForm>({
    join_type: 'LEFT',
    cardinality: 'one_to_many',
    cross_filter_direction: 'single',
    assume_integrity: false,
    is_active: true,
  });

  const schemaTables = useMemo<ModelTable[]>(() => {
    const tables = ((schema as { tables?: unknown[] } | null)?.tables ?? []) as Array<{
      name?: string;
      columns?: Array<string | { name?: string; type?: string }>;
    }>;

    return tables
      .map((table) => {
        const name = String(table.name || '').trim();
        if (!name) return null;
        return {
          name,
          columns: (table.columns ?? [])
            .map((column) => {
              if (typeof column === 'string') return { name: column, type: 'string' };
              const columnName = String(column?.name || '').trim();
              if (!columnName) return null;
              return { name: columnName, type: String(column?.type || 'string') };
            })
            .filter((column): column is ModelColumn => Boolean(column)),
        };
      })
      .filter((table): table is ModelTable => Boolean(table));
  }, [schema]);

  const tableOptions = useMemo(
    () => schemaTables.map((table) => ({ value: table.name, label: table.name })),
    [schemaTables],
  );

  const columnOptionsForTable = useCallback(
    (tableName?: string) =>
      schemaTables
        .find((table) => table.name === tableName)
        ?.columns.map((column) => ({
          value: column.name,
          label: `${column.name} (${column.type})`,
        })) ?? [],
    [schemaTables],
  );

  const load = useCallback(async () => {
    if (!dataSourceId) return;
    setLoading(true);
    try {
      setRows(await listRelationships(dataSourceId));
    } catch {
      setRows([]);
      message.error(t('relationships_load_failed'));
    } finally {
      setLoading(false);
    }
  }, [dataSourceId, t]);

  useEffect(() => {
    if (relationshipsProp) {
      setRows(relationshipsProp);
      return;
    }
    void load();
  }, [load, relationshipsProp]);

  // Found joins are offered for review; only what is picked is saved.
  const [reviewJoins, setReviewJoins] = useState(false);

  const handleAdd = async () => {
    if (!addForm.from_table || !addForm.from_column || !addForm.to_table || !addForm.to_column) {
      message.error(t('relationship_add_failed'));
      return;
    }
    try {
      await createRelationship(dataSourceId, {
        from_table: addForm.from_table,
        from_column: addForm.from_column,
        to_table: addForm.to_table,
        to_column: addForm.to_column,
        join_type: addForm.join_type || 'LEFT',
        cardinality: (addForm.cardinality || 'one_to_many') as 'one_to_one' | 'one_to_many' | 'many_to_many',
        cross_filter_direction: (addForm.cross_filter_direction || 'single') as 'both' | 'single',
        is_active: true,
        assume_integrity: false,
      });
      message.success(t('relationship_added'));
      setAddOpen(false);
      setAddForm(EMPTY_ADD);
      await load();
      onChanged?.();
    } catch {
      message.error(t('relationship_add_failed'));
    }
  };

  const handleEdit = async () => {
    if (!editRow) return;
    try {
      await updateRelationship(dataSourceId, editRow.id, {
        join_type: editForm.join_type,
        cardinality: editForm.cardinality as 'one_to_one' | 'one_to_many' | 'many_to_many' | undefined,
        cross_filter_direction: editForm.cross_filter_direction as 'both' | 'single' | undefined,
        assume_integrity: editForm.assume_integrity,
        is_active: editForm.is_active,
      });
      message.success(t('relationship_updated'));
      setEditRow(null);
      await load();
      onChanged?.();
    } catch {
      message.error(t('relationship_update_failed'));
    }
  };

  const labelFor = (sourceId: string) => sourceLabelById[sourceId] || sourceId;

  return (
    <AicserUi>
      <div className={compact ? 'data-model-compact' : 'data-model-panel'}>
        {!compact && <p className="mb-2 text-sm text-muted-foreground">{t('data_model_desc')}</p>}
        <div className="data-model-rel-toolbar mb-2 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => {
              if (relationshipsProp) {
                onChanged?.();
                return;
              }
              void load();
            }}
          >
            {loading ? <Spinner /> : <RefreshCw />}
            {t('refresh')}
          </Button>
          <Button size="sm" disabled={loading} onClick={() => setReviewJoins(true)}>
            {loading ? <Spinner /> : <Plus />}
            {t('auto_detect_relationships')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
            <Plus />
            {t('add_relationship')}
          </Button>
        </div>
        <div className="data-model-rel-table-wrap" style={compact ? { maxHeight: 220, overflow: 'auto' } : undefined}>
          {loading && rows.length === 0 ? (
            <Skeleton className="h-24 w-full" />
          ) : rows.length === 0 ? (
            <Empty title={t('no_relationships')} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[120px]">{t('rel_scope')}</TableHead>
                  <TableHead>{t('rel_from')}</TableHead>
                  <TableHead>{t('rel_to')}</TableHead>
                  <TableHead>{t('rel_join')}</TableHead>
                  <TableHead><UiText s="Cardinality" /></TableHead>
                  <TableHead><UiText s="Filter" /></TableHead>
                  <TableHead className="w-[88px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const cross = Boolean(r.to_data_source_id);
                  const toSourceId = r.to_data_source_id || r.data_source_id;
                  return (
                    <TableRow key={r.id}>
                      <TableCell>
                        {cross ? <Badge variant="secondary">{t('rel_cross_source')}</Badge> : <Badge variant="outline">{t('rel_same_source')}</Badge>}
                      </TableCell>
                      <TableCell>
                        <span className="block text-[11px] text-muted-foreground">{labelFor(r.data_source_id)}</span>
                        {r.from_table}.{r.from_column}
                      </TableCell>
                      <TableCell>
                        <span className="block text-[11px] text-muted-foreground">{labelFor(toSourceId)}</span>
                        {r.to_table}.{r.to_column}
                      </TableCell>
                      <TableCell><Badge variant="outline">{r.join_type}</Badge></TableCell>
                      <TableCell><Badge>{r.cardinality?.replaceAll('_', ' ')}</Badge></TableCell>
                      <TableCell>
                        <Badge variant={r.cross_filter_direction === 'both' ? 'secondary' : 'outline'}>
                          {r.cross_filter_direction === 'both' ? 'Both' : 'Single'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => {
                              setEditRow(r);
                              setEditForm({
                                join_type: r.join_type,
                                cardinality: r.cardinality,
                                cross_filter_direction: r.cross_filter_direction,
                                assume_integrity: r.assume_integrity,
                                is_active: r.is_active,
                              });
                            }}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive"
                            onClick={() =>
                              void deleteRelationship(r.data_source_id, r.id)
                                .then(() => load())
                                .then(() => onChanged?.())
                                .catch(() => message.error(t('rel_delete_failed')))
                            }
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
        <Dialog open={addOpen} onOpenChange={(open) => { if (!open) setAddOpen(false); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader><DialogTitle>{t('add_relationship')}</DialogTitle></DialogHeader>
            <div className="flex flex-col gap-3">
              <Field>
                <FieldLabel>{t('rel_from_table')}</FieldLabel>
                {tableOptions.length > 0 ? (
                  <Combobox
                    value={addForm.from_table || undefined}
                    placeholder="orders"
                    options={tableOptions}
                    disabled={schemaLoading}
                    onChange={(value) => setAddForm((prev) => ({ ...prev, from_table: value, from_column: '' }))}
                  />
                ) : (
                  <Input placeholder="orders" value={addForm.from_table} onChange={(e) => setAddForm((prev) => ({ ...prev, from_table: e.target.value, from_column: '' }))} />
                )}
              </Field>
              <Field>
                <FieldLabel>{t('rel_from_column')}</FieldLabel>
                {columnOptionsForTable(addForm.from_table).length > 0 ? (
                  <Combobox value={addForm.from_column || undefined} placeholder="customer_id" options={columnOptionsForTable(addForm.from_table)} disabled={schemaLoading} onChange={(value) => setAddForm((prev) => ({ ...prev, from_column: value }))} />
                ) : (
                  <Input placeholder="customer_id" value={addForm.from_column} onChange={(e) => setAddForm((prev) => ({ ...prev, from_column: e.target.value }))} />
                )}
              </Field>
              <Field>
                <FieldLabel>{t('rel_to_table')}</FieldLabel>
                {tableOptions.length > 0 ? (
                  <Combobox value={addForm.to_table || undefined} placeholder="customers" options={tableOptions} disabled={schemaLoading} onChange={(value) => setAddForm((prev) => ({ ...prev, to_table: value, to_column: '' }))} />
                ) : (
                  <Input placeholder="customers" value={addForm.to_table} onChange={(e) => setAddForm((prev) => ({ ...prev, to_table: e.target.value, to_column: '' }))} />
                )}
              </Field>
              <Field>
                <FieldLabel>{t('rel_to_column')}</FieldLabel>
                {columnOptionsForTable(addForm.to_table).length > 0 ? (
                  <Combobox value={addForm.to_column || undefined} placeholder="id" options={columnOptionsForTable(addForm.to_table)} disabled={schemaLoading} onChange={(value) => setAddForm((prev) => ({ ...prev, to_column: value }))} />
                ) : (
                  <Input placeholder="id" value={addForm.to_column} onChange={(e) => setAddForm((prev) => ({ ...prev, to_column: e.target.value }))} />
                )}
              </Field>
              <Field>
                <FieldLabel>{t('rel_join')}</FieldLabel>
                <NativeSelect className="w-full" value={addForm.join_type} onChange={(e) => setAddForm((prev) => ({ ...prev, join_type: e.target.value }))}>
                  <NativeSelectOption value="LEFT">LEFT</NativeSelectOption>
                  <NativeSelectOption value="INNER">INNER</NativeSelectOption>
                  <NativeSelectOption value="RIGHT">RIGHT</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel><UiText s="Cardinality" /></FieldLabel>
                <NativeSelect className="w-full" value={addForm.cardinality} onChange={(e) => setAddForm((prev) => ({ ...prev, cardinality: e.target.value }))}>
                  <NativeSelectOption value="one_to_one"><UiText s="One to one" /></NativeSelectOption>
                  <NativeSelectOption value="one_to_many"><UiText s="One to many" /></NativeSelectOption>
                  <NativeSelectOption value="many_to_many"><UiText s="Many to many" /></NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel><UiText s="Cross-filter direction" /></FieldLabel>
                <NativeSelect className="w-full" value={addForm.cross_filter_direction} onChange={(e) => setAddForm((prev) => ({ ...prev, cross_filter_direction: e.target.value }))}>
                  <NativeSelectOption value="single"><UiText s="Single direction" /></NativeSelectOption>
                  <NativeSelectOption value="both"><UiText s="Both directions" /></NativeSelectOption>
                </NativeSelect>
              </Field>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAddOpen(false)}>{tc('cancel')}</Button>
              <Button onClick={() => void handleAdd()}>{tc('ok')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={Boolean(editRow)} onOpenChange={(open) => { if (!open) setEditRow(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader><DialogTitle>{t('edit_relationship')}</DialogTitle></DialogHeader>
            {editRow ? (
              <p className="text-sm text-muted-foreground">
                {editRow.from_table}.{editRow.from_column} → {editRow.to_table}.{editRow.to_column}
              </p>
            ) : null}
            <div className="flex flex-col gap-3">
              <Field>
                <FieldLabel>{t('rel_join')}</FieldLabel>
                <NativeSelect className="w-full" value={editForm.join_type} onChange={(e) => setEditForm((prev) => ({ ...prev, join_type: e.target.value }))}>
                  <NativeSelectOption value="LEFT">LEFT</NativeSelectOption>
                  <NativeSelectOption value="INNER">INNER</NativeSelectOption>
                  <NativeSelectOption value="RIGHT">RIGHT</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel><UiText s="Cardinality" /></FieldLabel>
                <NativeSelect className="w-full" value={editForm.cardinality} onChange={(e) => setEditForm((prev) => ({ ...prev, cardinality: e.target.value }))}>
                  <NativeSelectOption value="one_to_one"><UiText s="One to one" /></NativeSelectOption>
                  <NativeSelectOption value="one_to_many"><UiText s="One to many" /></NativeSelectOption>
                  <NativeSelectOption value="many_to_many"><UiText s="Many to many" /></NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel><UiText s="Cross-filter direction" /></FieldLabel>
                <NativeSelect className="w-full" value={editForm.cross_filter_direction} onChange={(e) => setEditForm((prev) => ({ ...prev, cross_filter_direction: e.target.value }))}>
                  <NativeSelectOption value="single"><UiText s="Single direction" /></NativeSelectOption>
                  <NativeSelectOption value="both"><UiText s="Both directions" /></NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel>{t('rel_assume_integrity')}</FieldLabel>
                <NativeSelect className="w-full" value={String(editForm.assume_integrity)} onChange={(e) => setEditForm((prev) => ({ ...prev, assume_integrity: e.target.value === 'true' }))}>
                  <NativeSelectOption value="true">{t('rel_assume_integrity_yes')}</NativeSelectOption>
                  <NativeSelectOption value="false">{t('rel_assume_integrity_no')}</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel>{t('rel_active')}</FieldLabel>
                <NativeSelect className="w-full" value={String(editForm.is_active)} onChange={(e) => setEditForm((prev) => ({ ...prev, is_active: e.target.value === 'true' }))}>
                  <NativeSelectOption value="true">{t('rel_active_yes')}</NativeSelectOption>
                  <NativeSelectOption value="false">{t('rel_active_no')}</NativeSelectOption>
                </NativeSelect>
              </Field>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditRow(null)}>{tc('cancel')}</Button>
              <Button onClick={() => void handleEdit()}>{tc('ok')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      {reviewJoins ? (
        <SuggestJoinsDialog
          hostId={dataSourceId}
          existing={rows}
          onAdded={() => {
            if (!relationshipsProp) void load();
            onChanged?.();
          }}
          onClose={() => setReviewJoins(false)}
        />
      ) : null}
    </AicserUi>
  );
}

export default DataModelRelationships;
