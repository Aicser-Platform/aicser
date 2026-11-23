'use client';

import React from 'react';
import { BarChart3, Copy, Download, Lightbulb, Save, Sheet, Table2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CellOutput } from '@/services/notebookService';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

export type OutputAction = 'chart' | 'pivot' | 'save' | 'csv' | 'copy' | 'workbook';

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return v.toLocaleString(undefined, { maximumFractionDigits: 6 });
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`;
}

function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 px-2 py-1 text-xs text-muted-foreground">
      <Button size="sm" variant="outline" disabled={page <= 0} onClick={() => onChange(page - 1)}>Prev</Button>
      <span>{page + 1} / {pages}</span>
      <Button size="sm" variant="outline" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>Next</Button>
    </div>
  );
}

/** A cell's output: a table (first 200 rows), printed text, figures, or an error, with the
 * next steps people take from a result right beside it. */
export function CellOutputView({
  output, images, canChart = false, readOnly = true, onAction, onFix,
}: {
  output?: CellOutput | null;
  images?: string[];
  canChart?: boolean;
  readOnly?: boolean;
  onAction?: (action: OutputAction) => void;
  /** Ask the AI to fix the code behind this error (shown when AI is available). */
  onFix?: () => Promise<void>;
}) {
  const t = useTranslations('notebooks');
  const [fixing, setFixing] = React.useState(false);
  const [page, setPage] = React.useState(0);
  const blocks: React.ReactNode[] = [];
  if (output?.kind === 'error') {
    const fix = onFix
      ? async () => {
          setFixing(true);
          try {
            await onFix();
          } finally {
            setFixing(false);
          }
        }
      : undefined;
    blocks.push(
      <Alert
        key="err"
        variant="destructive"
        title={<pre className="nb-output-error">{output.text}</pre>}
        action={fix ? (
          <Button size="sm" variant="outline" disabled={fixing} onClick={() => void fix()}>
            {fixing ? <Spinner /> : <Lightbulb />}
            {t('fix_with_ai')}
          </Button>
        ) : undefined}
      />,
    );
  }
  if ((output?.kind === 'text' || output?.kind === 'table' || output?.kind === 'image') && output.text) {
    blocks.push(<pre key="text" className="nb-output-text">{output.text}</pre>);
  }
  if (output?.kind === 'table' && output.columns) {
    const rows = (output.rows ?? []) as unknown[][];
    const pageSize = 10;
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    const safePage = Math.min(page, pages - 1);
    const slice = rows.slice(safePage * pageSize, (safePage + 1) * pageSize);
    blocks.push(
      <div key="table" className="nb-output-table">
        <Table>
          <TableHeader>
            <TableRow>
              {output.columns.map((c, i) => (
                <TableHead key={`${i}`}>{c}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {slice.map((row, ri) => (
              <TableRow key={safePage * pageSize + ri}>
                {output.columns!.map((_, i) => (
                  <TableCell key={i} className="max-w-[16rem] truncate">{cellText(row[i])}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager page={safePage} pages={pages} onChange={setPage} />
        <div className="nb-output-footer">
          <span className="nb-output-meta text-sm text-muted-foreground">
            {t('rows_shown', { shown: rows.length, total: output.row_count ?? rows.length })}
            {output.duration_ms != null ? ` · ${formatMs(output.duration_ms)}` : ''}
          </span>
          {onAction ? (
            <div className="flex flex-wrap items-center gap-0.5">
              {canChart && !readOnly ? (
                <Button size="sm" variant="ghost" onClick={() => onAction('chart')}><BarChart3 />{t('chart_this')}</Button>
              ) : null}
              {canChart && !readOnly ? (
                <Button size="sm" variant="ghost" onClick={() => onAction('pivot')}><Table2 />{t('pivot_this')}</Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => onAction('save')}><Save />{t('save_as_dataset')}</Button>
              <Button size="sm" variant="ghost" onClick={() => onAction('workbook')}><Sheet />{t('open_as_sheet')}</Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="sm" variant="ghost" onClick={() => onAction('csv')}><Download />{t('download_csv')}</Button>
                </TooltipTrigger>
                <TooltipContent>{t('download_csv_help')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="icon-sm" variant="ghost" aria-label={t('copy_rows')} onClick={() => onAction('copy')}><Copy /></Button>
                </TooltipTrigger>
                <TooltipContent>{t('copy_rows_help')}</TooltipContent>
              </Tooltip>
            </div>
          ) : null}
        </div>
      </div>,
    );
  } else if (output && output.kind !== 'error' && output.duration_ms != null) {
    blocks.push(<span key="took" className="nb-output-meta text-sm text-muted-foreground">{formatMs(output.duration_ms)}</span>);
  }
  for (const [i, src] of (images ?? (output?.image ? [output.image] : [])).entries()) {
    // eslint-disable-next-line @next/next/no-img-element
    blocks.push(<img key={`img-${i}`} className="nb-output-image" src={src} alt={t('figure_alt', { n: i + 1 })} />);
  }
  if (!blocks.length) return null;
  return <AicserUi><div className="nb-output">{blocks}</div></AicserUi>;
}

/** Rows as CSV (RFC 4180), with a guard against spreadsheet formula injection. */
export function toCsv(columns: string[], rows: unknown[][]): string {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n');
}

export function toTsv(columns: string[], rows: unknown[][]): string {
  const clean = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/[\t\r\n]+/g, ' ');
  return [columns.map(clean).join('\t'), ...rows.map((r) => r.map(clean).join('\t'))].join('\n');
}
