'use client';

import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { notify as message } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';

type FieldType = 'text' | 'number' | 'date' | 'boolean';
type Field = { name: string; type: FieldType; instruction: string };
type Row = Record<string, unknown> & { document: string; _error?: string | null };

const blank = (): Field => ({ name: '', type: 'text', instruction: '' });

/**
 * Documents to a table: name the fields to pull out, check them on a few documents, then save one
 * row per document as a table that works like any other connection.
 */
export function ExtractTableModal({ open, libraryId, libraryName, onClose }: {
  open: boolean;
  libraryId: string;
  libraryName: string;
  onClose: () => void;
}) {
  const t = useTranslations('knowledge');
  const router = useRouter();
  const [fields, setFields] = useState<Field[]>([blank()]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [columns, setColumns] = useState<string[]>([]);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);
  const ready = fields.filter((f) => f.name.trim());

  const update = (i: number, patch: Partial<Field>) => {
    setFields((list) => list.map((f, j) => (j === i ? { ...f, ...patch } : f)));
    setRows(null);
  };

  const preview = async () => {
    setBusy('preview');
    try {
      const res = await fetchApi<{ columns: string[]; rows: Row[] }>(
        `/knowledge/libraries/${encodeURIComponent(libraryId)}/extract`,
        { method: 'POST', body: JSON.stringify({ fields: ready, limit: 3 }) },
      );
      setColumns(res.columns);
      setRows(res.rows);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    try {
      const res = await fetchApi<{ data_source_id: string; name: string; rows: number; failed: number }>(
        `/knowledge/libraries/${encodeURIComponent(libraryId)}/extract/save`,
        { method: 'POST', body: JSON.stringify({ fields: ready, name: t('extract_table_name', { library: libraryName }) }) },
      );
      message.success(t('extract_saved', { rows: res.rows, failed: res.failed }));
      onClose();
      router.push(`/data/sources/${encodeURIComponent(res.data_source_id)}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-[min(96vw,1200px)]">
        <DialogHeader>
          <DialogTitle>{t('extract_title')}</DialogTitle>
        </DialogHeader>
        <AicserUi>
          <p className="m-0 text-sm text-muted-foreground">{t('extract_hint')}</p>
          <div className="mt-3 flex flex-col gap-2">
            {fields.map((f, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input
                  className="w-48"
                  value={f.name}
                  placeholder={t('extract_field_name')}
                  aria-label={t('extract_field_name')}
                  onChange={(e) => update(i, { name: e.target.value })}
                />
                <NativeSelect
                  className="w-32"
                  aria-label={t(`extract_type_${f.type}`)}
                  value={f.type}
                  onChange={(e) => update(i, { type: e.target.value as FieldType })}
                >
                  {(['text', 'number', 'date', 'boolean'] as FieldType[]).map((v) => (
                    <NativeSelectOption key={v} value={v}>{t(`extract_type_${v}`)}</NativeSelectOption>
                  ))}
                </NativeSelect>
                <Input
                  value={f.instruction}
                  placeholder={t('extract_field_instruction')}
                  aria-label={t('extract_field_instruction')}
                  onChange={(e) => update(i, { instruction: e.target.value })}
                />
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={t('extract_remove_field')}
                  disabled={fields.length === 1}
                  onClick={() => setFields((list) => list.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button variant="outline" className="w-fit" onClick={() => setFields((list) => [...list, blank()])} disabled={fields.length >= 20}>
              <Plus />
              {t('extract_add_field')}
            </Button>
          </div>
          {rows ? (
            <div className="mt-4">
              {rows.some((r) => r._error) ? <Alert variant="warning" title={t('extract_some_failed')} className="mb-2" /> : null}
              {rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('extract_no_documents')}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      {columns.map((c) => <TableHead key={c}>{c}</TableHead>)}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={String(r.document_id ?? r.document)}>
                        {columns.map((c) => (
                          <TableCell key={c}>
                            {r[c] === null || r[c] === undefined ? <span className="text-muted-foreground">—</span> : String(r[c])}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          ) : null}
        </AicserUi>
        <DialogFooter>
          <Button variant="outline" onClick={() => void preview()} disabled={!ready.length || busy != null}>
            {busy === 'preview' ? <Spinner /> : null}
            {t('extract_preview')}
          </Button>
          <Button onClick={() => void save()} disabled={!rows || !ready.length || busy === 'save'}>
            {busy === 'save' ? <Spinner /> : null}
            {t('extract_save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
