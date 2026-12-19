'use client';

/** One uploaded file in the Drive: a preview, what it became, and — for forms — the fields read from it
 * with their confidence and the words they came from, to correct and approve. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, CircleCheck, CircleSlash, Download, MessageSquare, RotateCw, ScanText, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { cn } from '@/lib/ui/utils';
import { useFriendlyMessage } from '@/utils/friendlyError';
import {
  type Extraction,
  type FileLane,
  filesService,
  type TemplateField,
  type WorkspaceFile,
} from '@/services/filesService';

const BUSY = new Set(['queued', 'processing', 'running']);

export function FilePanel({ fileId, projectId, onClose }: Readonly<{ fileId: string | null; projectId: string | null; onClose: () => void }>) {
  return (
    <Sheet open={!!fileId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-4xl">
        {fileId ? <PanelBody fileId={fileId} projectId={projectId} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function PanelBody({ fileId, projectId }: Readonly<{ fileId: string; projectId: string | null }>) {
  const message = useFriendlyMessage();
  const t = useTranslations('files');
  const router = useRouter();
  const qc = useQueryClient();
  const file = useQuery({
    queryKey: ['workspace-file', fileId, projectId],
    queryFn: () => filesService.get(fileId, projectId),
    refetchInterval: (q) => {
      const d = q.state.data;
      return d && (BUSY.has(d.status) || (d.extraction && BUSY.has(d.extraction.status))) ? 2000 : false;
    },
  });
  const f = file.data;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['workspace-file', fileId] });
    void qc.invalidateQueries({ queryKey: ['drive-files'] });
  };
  const lane = useMutation({
    mutationFn: (kind: FileLane) => filesService.update(fileId, projectId, { kind }),
    onSuccess: refresh,
    onError: (e) => toast.error(message(e)),
  });
  const again = useMutation({ mutationFn: () => filesService.reprocess(fileId, projectId), onSuccess: refresh });

  if (file.isPending) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!f) return <p className="p-6 text-sm text-muted-foreground">{t('not_found')}</p>;

  const download = () =>
    void filesService.original(f.id, projectId).then(({ blob }) => {
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: f.name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, (e: unknown) => toast.error(message(e)));

  return (
    <div className="flex min-h-full flex-col">
      <SheetHeader className="border-b px-6 py-4">
        <div className="flex items-start gap-3 pr-8">
          <div className="min-w-0 flex-1">
            <SheetTitle className="truncate">{f.detail.title || f.name}</SheetTitle>
            <SheetDescription className="truncate">
              {[f.detail.title ? f.name : null, f.doc_type ? (t.has(`types.${f.doc_type}`) ? t(`types.${f.doc_type}`) : f.doc_type) : null, size(f.size)]
                .filter(Boolean)
                .join(' · ')}
            </SheetDescription>
          </div>
          <StatusBadge status={f.status} />
          <Button variant="ghost" size="icon-sm" aria-label={t('download')} onClick={download}>
            <Download />
          </Button>
        </div>
      </SheetHeader>

      <div className="grid flex-1 gap-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Preview file={f} projectId={projectId} />
        <div className="space-y-5 border-l-0 p-6 md:border-l">
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-sm font-medium">{t('use_as')}</h3>
              <Segmented
                size="sm"
                label={t('use_as')}
                value={(f.kind ?? 'document') as FileLane}
                onChange={(v) => lane.mutate(v)}
                options={(['data', 'document', 'form'] as const).map((k) => ({ value: k, label: t(`lane.${k}`) }))}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              {f.status === 'failed' ? f.error : f.detail.summary || f.detail.reason || t(`lane_hint.${f.kind ?? 'document'}`)}
            </p>
            <div className="flex flex-wrap gap-2">
              {f.links.data_source_id && (
                <Button size="sm" onClick={() => router.push(`/chat?data_source_id=${encodeURIComponent(f.links.data_source_id!)}`)}>
                  <MessageSquare /> {t('ask_data')}
                </Button>
              )}
              {f.links.knowledge_document_id && (
                <Button size="sm" variant="outline" onClick={() => router.push('/knowledge')}>
                  {t('open_knowledge')}
                </Button>
              )}
              {f.status === 'failed' && (
                <Button size="sm" variant="outline" onClick={() => again.mutate()} disabled={again.isPending}>
                  <RotateCw /> {t('try_again')}
                </Button>
              )}
            </div>
            {f.detail.kept_out_of_search && <p className="text-xs text-muted-foreground">{t('kept_out_of_search')}</p>}
            {f.detail.ocr?.engine && (
              <p className="text-xs text-muted-foreground">
                {t('read_with', { engine: (t.has(`ocr.${f.detail.ocr.engine}`) ? t(`ocr.${f.detail.ocr.engine}`) : f.detail.ocr.engine) })}
              </p>
            )}
          </section>

          {f.kind === 'form' && (
            <section className="space-y-3 border-t pt-5">
              {f.extraction ? (
                <ExtractionReview extractionId={f.extraction.id} projectId={projectId} onChange={refresh} />
              ) : (
                <ReadFields file={f} projectId={projectId} onStarted={refresh} />
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function size(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function StatusBadge({ status }: Readonly<{ status: string }>) {
  const t = useTranslations('files');
  const variant = status === 'failed' ? 'destructive' : status === 'needs_review' ? 'warning' : status === 'ready' || status === 'approved' ? 'secondary' : 'outline';
  return <Badge variant={variant}>{(t.has(`status.${status}`) ? t(`status.${status}`) : status)}</Badge>;
}

function Preview({ file, projectId }: Readonly<{ file: WorkspaceFile; projectId: string | null }>) {
  const t = useTranslations('files');
  const visual = /^(pdf|png|jpe?g|webp)$/i.test(file.ext);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!visual) return undefined;
    let made: string | null = null;
    let live = true;
    void filesService.original(file.id, projectId, true).then(({ blob }) => {
      if (!live) return;
      made = URL.createObjectURL(file.ext.toLowerCase() === 'pdf' ? new Blob([blob], { type: 'application/pdf' }) : blob);
      setUrl(made);
    }, () => undefined);
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file.id, file.ext, projectId, visual]);
  if (!visual) {
    return (
      <div className="flex min-h-48 items-center justify-center bg-muted/40 p-6 text-sm text-muted-foreground">
        {t('no_preview', { ext: file.ext.toUpperCase() })}
      </div>
    );
  }
  if (!url) return <Skeleton className="m-6 h-96" />;
  return file.ext.toLowerCase() === 'pdf' ? (
    <iframe title={file.name} src={url} className="h-[70vh] w-full bg-muted/40" />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={file.name} className="max-h-[70vh] w-full bg-muted/40 object-contain" />
  );
}

function ReadFields({ file, projectId, onStarted }: Readonly<{ file: WorkspaceFile; projectId: string | null; onStarted: () => void }>) {
  const message = useFriendlyMessage();
  const t = useTranslations('files');
  const starters = useQuery({ queryKey: ['file-starters'], queryFn: () => filesService.starters(), staleTime: Infinity });
  const templates = useQuery({ queryKey: ['file-templates', projectId], queryFn: () => filesService.templates(projectId) });
  const start = useMutation({
    mutationFn: (body: { template_id?: string; starter?: string }) => filesService.extract(file.id, projectId, body),
    onSuccess: onStarted,
    onError: (e) => toast.error(message(e)),
  });
  const mine = templates.data?.items ?? [];
  const copied = new Set(mine.map((x) => x.starter).filter(Boolean));
  const suggested = file.detail.suggest_starter;
  const builtIn = (starters.data?.items ?? [])
    .filter((s) => !copied.has(s.key))
    .sort((a, b) => Number(b.key === suggested) - Number(a.key === suggested));
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">{t('read_fields')}</h3>
        <p className="text-sm text-muted-foreground">{t('read_fields_hint')}</p>
      </div>
      <div className="grid gap-2">
        {mine.map((tpl) => (
          <TemplateChoice key={tpl.id} title={tpl.name} fields={tpl.fields.map((x) => x.label || x.name)}
            busy={start.isPending} onPick={() => start.mutate({ template_id: tpl.id })} suggested={tpl.doc_type === file.doc_type} />
        ))}
        {builtIn.map((s) => (
          <TemplateChoice key={s.key} title={s.name} fields={s.fields} busy={start.isPending}
            onPick={() => start.mutate({ starter: s.key })} suggested={s.key === suggested} />
        ))}
      </div>
    </div>
  );
}

function TemplateChoice({ title, fields, onPick, busy, suggested }: Readonly<{ title: string; fields: string[]; onPick: () => void; busy: boolean; suggested: boolean }>) {
  const t = useTranslations('files');
  return (
    <button type="button" disabled={busy} onClick={onPick}
      className={cn('rounded-lg border p-3 text-left transition-colors hover:bg-muted/60 disabled:opacity-60', suggested && 'border-primary/50 bg-primary/5')}>
      <div className="flex items-center gap-2 text-sm font-medium">
        <ScanText className="size-4 text-muted-foreground" /> {title}
        {suggested && <Badge variant="outline">{t('suggested')}</Badge>}
      </div>
      <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{fields.join(', ')}</p>
    </button>
  );
}

// ── review ─────────────────────────────────────────────────────────────────────────────────

type Draft = Record<string, unknown>;

export function ExtractionReview({ extractionId, projectId, onChange }: Readonly<{ extractionId: string; projectId: string | null; onChange?: () => void }>) {
  const message = useFriendlyMessage();
  const t = useTranslations('files');
  const qc = useQueryClient();
  const ex = useQuery({
    queryKey: ['file-extraction', extractionId, projectId],
    queryFn: () => filesService.extraction(extractionId, projectId),
    refetchInterval: (q) => (q.state.data && BUSY.has(q.state.data.status) ? 2000 : false),
  });
  const [draft, setDraft] = useState<Draft>({});
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject') => filesService.review(extractionId, projectId, { decision, values: draft }),
    onSuccess: (res) => {
      if (res.collect_error) toast.warning(t('approved_not_collected', { reason: res.collect_error }));
      else toast.success(res.status === 'approved' ? t('approved') : t('rejected'));
      setDraft({});
      void qc.invalidateQueries({ queryKey: ['file-extraction', extractionId] });
      void qc.invalidateQueries({ queryKey: ['file-extractions'] });
      onChange?.();
    },
    onError: (e) => toast.error(message(e)),
  });
  const e = ex.data;
  if (!e) return <Skeleton className="h-48" />;
  if (BUSY.has(e.status)) {
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t('reading', { template: e.template?.name ?? '' })}</h3>
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}
      </div>
    );
  }
  if (e.status === 'failed') {
    return <p className="text-sm text-destructive">{e.error}</p>;
  }
  const tpl = e.template;
  const fields = tpl?.fields ?? [];
  const lines = tpl?.line_items?.fields?.length ? tpl.line_items : null;
  const value = (name: string) => (name in draft ? draft[name] : e.values[name]);
  const decided = e.status === 'approved' || e.status === 'rejected';
  const failed = e.checks.filter((c) => c.ok === false);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{tpl?.name}</h3>
        <StatusBadge status={e.status} />
      </div>
      {e.masked && <p className="text-sm text-muted-foreground">{t('masked')}</p>}
      {failed.length > 0 && (
        <div className="space-y-1 rounded-lg bg-amber-500/10 p-3 text-sm">
          {failed.map((c) => (
            <p key={c.expr} className="flex gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{c.message}{c.detail ? ` (${c.detail})` : ''}</span></p>
          ))}
        </div>
      )}
      <div className="space-y-2">
        {fields.map((fd) => (
          <FieldRow key={fd.name} field={fd} value={value(fd.name)} evidence={e.evidence[fd.name]} disabled={decided || e.masked}
            onChange={(v) => setDraft((d) => ({ ...d, [fd.name]: v }))} />
        ))}
      </div>
      {lines && (
        <LinesTable spec={lines.fields!} label={lines.label || t('line_items')}
          rows={(value(lines.name || 'lines') as Draft[] | undefined) ?? []} disabled={decided || e.masked}
          onChange={(rows) => setDraft((d) => ({ ...d, [lines.name || 'lines']: rows }))} />
      )}
      {!decided && !e.masked && (
        <div className="flex gap-2 pt-1">
          <Button onClick={() => decide.mutate('approve')} disabled={decide.isPending}><Check /> {t('approve')}</Button>
          <Button variant="ghost" onClick={() => decide.mutate('reject')} disabled={decide.isPending}><X /> {t('reject')}</Button>
        </div>
      )}
      {e.status === 'approved' && e.output.app_id && (
        <a className="text-sm text-primary hover:underline" href={`/apps?app=${encodeURIComponent(e.output.app_id)}`}>{t('see_rows')}</a>
      )}
    </div>
  );
}

const inputType = (f: TemplateField) =>
  f.type === 'date' ? 'date' : ['number', 'money', 'percent', 'integer'].includes(f.type) ? 'number' : 'text';

function FieldRow({ field, value, evidence, disabled, onChange }: Readonly<{
  field: TemplateField; value: unknown; evidence?: Extraction['evidence'][string]; disabled: boolean; onChange: (v: unknown) => void;
}>) {
  const t = useTranslations('files');
  const conf = evidence?.confidence;
  const low = value != null && conf != null && conf < 0.85;
  const shown = value == null ? '' : String(value);
  return (
    <label className="grid grid-cols-[9rem_minmax(0,1fr)] items-start gap-2">
      <span className="pt-1.5 text-sm text-muted-foreground">
        {field.label || field.name}{field.required ? ' *' : ''}
      </span>
      <span className="space-y-1">
        {field.type === 'boolean' ? (
          <Segmented size="sm" label={field.label || field.name} value={value === true ? 'yes' : value === false ? 'no' : ''}
            onChange={(v) => onChange(v === 'yes')}
            options={[{ value: 'yes', label: t('yes'), disabled }, { value: 'no', label: t('no'), disabled }]} />
        ) : (
          <Input type={inputType(field)} value={shown} disabled={disabled} step="any"
            aria-invalid={evidence?.check_failed || (field.required && value == null) || undefined}
            className={cn(low && 'border-amber-500/60')} onChange={(ev) => onChange(ev.target.value)} />
        )}
        {(evidence?.quote || low) && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {evidence?.grounded === false ? <CircleSlash className="size-3 text-amber-600 dark:text-amber-400" /> : <CircleCheck className="size-3" />}
            <span className="truncate">
              {evidence?.grounded === false ? t('not_found_in_file') : evidence?.quote ? `“${evidence.quote}”` : ''}
              {evidence?.page ? ` · ${t('page', { n: evidence.page })}` : ''}
              {low ? ` · ${t('confidence', { pct: Math.round((conf ?? 0) * 100) })}` : ''}
            </span>
          </span>
        )}
      </span>
    </label>
  );
}

function LinesTable({ spec, rows, label, disabled, onChange }: Readonly<{
  spec: TemplateField[]; rows: Draft[]; label: string; disabled: boolean; onChange: (rows: Draft[]) => void;
}>) {
  const t = useTranslations('files');
  const cols = useMemo(() => spec.slice(0, 6), [spec]);
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">{label} <span className="font-normal text-muted-foreground">· {rows.length}</span></h4>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>{cols.map((c) => <th key={c.name} className="px-2 py-1.5 font-medium">{c.label || c.name}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t">
                {cols.map((c) => (
                  <td key={c.name} className="p-1">
                    <Input className="h-7" type={inputType(c)} step="any" disabled={disabled} value={r[c.name] == null ? '' : String(r[c.name])}
                      onChange={(ev) => onChange(rows.map((row, j) => (j === i ? { ...row, [c.name]: ev.target.value } : row)))} />
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={cols.length} className="px-2 py-3 text-center text-xs text-muted-foreground">{t('no_lines')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
