'use client';

import React from 'react';
import { Download, FileText, MoreHorizontal, Save, Trash2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { FileButton } from '@/components/aicser-ui/file-button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { Variable } from '../hooks/usePythonRuntime';
import type { NotebookFileRow } from '../hooks/useNotebookFiles';

/** What Python holds right now. Clicking a name types it into the cell being edited. */
export function VariablesPanel({ variables, onInsert }: { variables: Variable[]; onInsert: (text: string) => void }) {
  const t = useTranslations('notebooks');
  if (!variables.length) return <p className="nb-side__hint m-0 text-muted-foreground">{t('side_variables_empty')}</p>;
  return (
    <ul className="nb-side__results">
      {variables.map((v) => (
        <li key={v.name}>
          <button type="button" className="nb-side__result" title={v.about ? `${v.kind}: ${v.about}` : v.kind} onClick={() => onInsert(v.name)}>
            <strong className="truncate">{v.name}</strong>
            <span className="nb-side__meta truncate text-muted-foreground">{v.about ? `${v.kind} · ${v.about}` : v.kind}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The Python that opens a file. */
export function readCode(name: string): string {
  const q = JSON.stringify(name);
  if (/\.(csv|txt)$/i.test(name)) return `pd.read_csv(${q})`;
  if (/\.tsv$/i.test(name)) return `pd.read_csv(${q}, sep="\\t")`;
  if (/\.xlsx?$/i.test(name)) return `pd.read_excel(${q})`;
  if (/\.json$/i.test(name)) return `pd.read_json(${q})`;
  if (/\.parquet$/i.test(name)) return `pd.read_parquet(${q})`;
  return `open(${q}).read()`;
}

/** Files Python can open by name: the ones kept with the notebook, and the ones its code wrote in this session. */
export function FilesPanel({ files, canEdit, uploading, onUpload, onInsert, onDownload, onKeep, onRemove }: {
  files: NotebookFileRow[];
  canEdit: boolean;
  uploading: boolean;
  onUpload: (files: File[]) => void;
  onInsert: (text: string) => void;
  onDownload: (file: NotebookFileRow) => void;
  onKeep: (file: NotebookFileRow) => void;
  onRemove: (file: NotebookFileRow) => void;
}) {
  const t = useTranslations('notebooks');
  return (
    <>
      <FileButton size="sm" variant="outline" className="w-full" multiple disabled={uploading} onFiles={onUpload}>
        <Upload />{t(uploading ? 'files_uploading' : 'files_upload')}
      </FileButton>
      {files.length ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {files.map((f) => (
            <li key={f.name} className="flex min-w-0 items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="nb-side__item min-w-0 flex-1" onClick={() => onInsert(readCode(f.name))}>
                    <FileText className="size-3.5 shrink-0" aria-hidden />
                    <span className="nb-side__node">
                      <span className="truncate">{f.name}</span>
                      <span className="nb-side__meta text-muted-foreground">{f.unsaved ? t('files_unsaved') : size(f.size)}</span>
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>{f.unsaved ? t('files_unsaved_help') : t('files_insert')}</TooltipContent>
              </Tooltip>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="ghost" aria-label={t('files_menu', { name: f.name })}><MoreHorizontal /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onDownload(f)}><Download />{t('files_download')}</DropdownMenuItem>
                  {f.unsaved && canEdit ? <DropdownMenuItem onSelect={() => onKeep(f)}><Save />{t('files_keep')}</DropdownMenuItem> : null}
                  {canEdit || !f.kept ? <DropdownMenuItem variant="destructive" onSelect={() => onRemove(f)}><Trash2 />{t('delete')}</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      ) : <p className="nb-side__hint m-0 text-muted-foreground">{t('files_empty')}</p>}
    </>
  );
}
