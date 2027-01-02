'use client';

import React, { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Inbox, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Field, FieldLabel } from '@/components/aicser-ui/field';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Textarea } from '@/components/aicser-ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify } from '@/lib/ui/notify';
import { useDataSources } from '@/hooks/useDataSources';
import { fetchApi } from '@/utils/api';
import { useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

const ACCEPT = '.pbix,.pbit,.twb,.twbx';

type ReportRow = {
  filename: string;
  tool?: string;
  pages?: number;
  visuals?: number;
  calculations?: number;
  shared_calculations?: number;
  error?: string;
};

/** Power BI or Tableau files, rebuilt here by the Agent on a connection the person picks. Several
 *  files show an inventory first (what each holds, what they share) so a move can be planned. */
export function ImportReportModal({ open, projectId, onClose }: { open: boolean; projectId?: string | null; onClose: () => void }) {
  const uiText = useUiText();
  const t = useTranslations('dashboard_tabs');
  const router = useRouter();
  const message = notify;
  const { dataSources } = useDataSources(projectId);
  const [files, setFiles] = useState<File[]>([]);
  const [inventory, setInventory] = useState<ReportRow[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [sourceId, setSourceId] = useState<string>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFiles([]);
    setInventory(null);
    setSelected([]);
    setNote('');
  };

  const readInventory = async (list: File[]) => {
    const fd = new FormData();
    list.forEach((f) => fd.append('files', f));
    try {
      const res = await fetchApi<{ reports: ReportRow[] }>('/api/bi/migrate/inventory', { method: 'POST', body: fd });
      setInventory(res.reports);
      setSelected(res.reports.filter((r) => !r.error).map((r) => r.filename));
    } catch (e) {
      message.error(plainError(e, t('import_report_failed')));
    }
  };

  const onFiles = (list: File[]) => {
    setFiles(list);
    if (list.length > 1) void readInventory(list);
    else setInventory(null);
  };

  const start = async () => {
    const chosen = files.length > 1 ? files.filter((f) => selected.includes(f.name)) : files;
    if (!chosen.length || !sourceId) return;
    setBusy(true);
    let firstTask: string | null = null;
    let failed = 0;
    for (const file of chosen) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('data_source_id', sourceId);
      if (projectId) fd.append('project_id', String(projectId));
      if (note.trim()) fd.append('note', note.trim());
      try {
        const res = await fetchApi<{ task: { id: string } }>('/api/bi/migrate', { method: 'POST', body: fd });
        firstTask = firstTask ?? res.task.id;
      } catch (e) {
        failed += 1;
        message.error(`${file.name}: ${plainError(e, t('import_report_failed'))}`);
      }
    }
    setBusy(false);
    if (!firstTask) return;
    if (failed === 0) {
      reset();
      onClose();
    }
    router.push(chosen.length > 1 ? '/agent' : `/agent?task=${encodeURIComponent(firstTask)}`);
  };

  const count = files.length > 1 ? selected.length : files.length;
  const close = () => {
    reset();
    onClose();
  };
  const selectable = inventory?.filter((r) => !r.error) ?? [];
  const allChecked = selectable.length > 0 && selectable.every((r) => selected.includes(r.filename));

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent className={inventory ? 'sm:max-w-[760px]' : 'sm:max-w-[520px]'}>
        <DialogHeader>
          <DialogTitle>{t('import_report')}</DialogTitle>
        </DialogHeader>
        {open ? (
          <div className="flex flex-col gap-4">
            <div
              className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-input px-4 py-6 text-center"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = Array.from(e.dataTransfer.files);
                if (dropped.length) onFiles(dropped);
              }}
            >
              <input
                ref={inputRef}
                type="file"
                hidden
                accept={ACCEPT}
                multiple
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (picked.length) onFiles(picked);
                }}
              />
              <Inbox className="size-8 text-muted-foreground" />
              <p className="m-0 text-sm">{t('import_report_drop')}</p>
            </div>
            {!inventory && files.length ? (
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                {files.map((f) => (
                  <li key={f.name} className="flex items-center justify-between gap-2">
                    <span className="truncate">{f.name}</span>
                    <Button variant="ghost" size="icon-xs" aria-label={uiText("Remove")} onClick={() => onFiles(files.filter((file) => file.name !== f.name))}>
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {inventory ? (
              <div className="max-h-[280px] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8">
                        <Checkbox
                          checked={allChecked}
                          aria-label={t('import_col_report')}
                          onCheckedChange={(c) => setSelected(c === true ? selectable.map((r) => r.filename) : [])}
                        />
                      </TableHead>
                      <TableHead>{t('import_col_report')}</TableHead>
                      <TableHead className="w-[100px]">{t('import_col_tool')}</TableHead>
                      <TableHead className="w-[70px] text-right">{t('import_col_pages')}</TableHead>
                      <TableHead className="w-[70px] text-right">{t('import_col_visuals')}</TableHead>
                      <TableHead className="w-[110px] text-right">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>{t('import_col_calcs')}</span>
                          </TooltipTrigger>
                          <TooltipContent>{t('import_col_shared_tip')}</TooltipContent>
                        </Tooltip>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {inventory.map((r) => (
                      <TableRow key={r.filename} data-state={selected.includes(r.filename) ? 'selected' : undefined}>
                        <TableCell>
                          <Checkbox
                            checked={selected.includes(r.filename)}
                            disabled={Boolean(r.error)}
                            aria-label={r.filename}
                            onCheckedChange={(c) => {
                              setSelected((prev) => (c === true ? [...prev, r.filename] : prev.filter((name) => name !== r.filename)));
                            }}
                          />
                        </TableCell>
                        <TableCell>
                          <span className="block max-w-[260px] truncate" title={r.filename}>{r.filename}</span>
                          {r.error ? <span className="block text-xs text-destructive">{r.error}</span> : null}
                        </TableCell>
                        <TableCell>{r.tool}</TableCell>
                        <TableCell className="text-right">{r.pages}</TableCell>
                        <TableCell className="text-right">{r.visuals}</TableCell>
                        <TableCell className="text-right">
                          {r.error ? null : (
                            <>
                              {r.calculations}
                              {r.shared_calculations ? <span className="text-muted-foreground"> · {t('import_shared', { count: r.shared_calculations })}</span> : null}
                            </>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : null}
            <Field>
              <FieldLabel>{t('import_report_source')}</FieldLabel>
              <Combobox
                aria-label={t('import_report_source')}
                value={sourceId}
                onChange={setSourceId}
                options={dataSources.map((s: { id: string; name: string }) => ({ value: s.id, label: s.name }))}
              />
            </Field>
            <Field>
              <FieldLabel>{t('import_report_note')}</FieldLabel>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} />
            </Field>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>{t('cancel')}</Button>
          <Button disabled={!count || !sourceId || busy} onClick={() => void start()}>
            {busy ? <Spinner /> : null}
            {count > 1 ? t('import_report_start_many', { count }) : t('import_report_start')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
