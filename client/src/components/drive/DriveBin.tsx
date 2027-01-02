'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileIcon, Folder as FolderIcon, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { filesService } from '@/services/filesService';
import { folderService } from '@/services/folderService';
import { Section } from './FileViews';
import { plainError } from '@/lib/ui/plainError';

const message = (e: unknown) => (plainError(e));
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

/**
 * Drive › Bin: folders and uploads deleted on the web, in Aicser Desktop or from a file manager (Explorer, Finder,
 * Files). Restore puts each back where it was; a folder comes back with what was filed in it. Folders stay 30 days.
 */
export function DriveBin({ projectId, onRestored }: Readonly<{ projectId: string | null; onRestored: () => void }>) {
  const t = useTranslations('drive');
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const folders = useQuery({ queryKey: ['drive-bin', 'folders', projectId], queryFn: () => folderService.bin(projectId) });
  const files = useQuery({ queryKey: ['drive-bin', 'files', projectId], queryFn: () => filesService.bin(projectId) });

  const act = async (key: string, run: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await run();
      toast.success(done);
      await qc.invalidateQueries({ queryKey: ['drive-bin'] });
      onRestored();
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(null);
    }
  };

  if (folders.isPending || files.isPending) return <Skeleton className="h-40 w-full" />;
  const folderRows = folders.data?.items ?? [];
  const fileRows = files.data?.items ?? [];
  const failed = folders.error ?? files.error;
  if (failed && !folderRows.length && !fileRows.length)
    return (
      <p role="alert" className="m-0 text-sm text-destructive">
        {t('load_failed', { reason: message(failed) })}
      </p>
    );
  if (!folderRows.length && !fileRows.length)
    return (
      <p className="m-0 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{t('bin_empty')}</p>
    );

  return (
    <div className="flex flex-col gap-6">
      <p className="m-0 text-sm text-muted-foreground">{t('bin_hint', { days: folders.data?.days ?? 30 })}</p>
      {folderRows.length ? (
        <Section title={t('folders')}>
          <ul className="m-0 flex list-none flex-col divide-y rounded-lg border p-0">
            {folderRows.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2">
                <FolderIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{f.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[when(f.deleted_at), t('bin_items', { count: f.items + f.folders })].join(' · ')}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void act(f.id, () => folderService.restore(f.id, projectId), t('restored', { name: f.name }))}
                >
                  <RotateCcw /> {t('restore')}
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {fileRows.length ? (
        <Section title={t('files')}>
          <ul className="m-0 flex list-none flex-col divide-y rounded-lg border p-0">
            {fileRows.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2">
                <FileIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{f.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{when(f.deleted_at)}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void act(f.id, () => filesService.restore(f.id, projectId), t('restored', { name: f.name }))}
                >
                  <RotateCcw /> {t('restore')}
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
