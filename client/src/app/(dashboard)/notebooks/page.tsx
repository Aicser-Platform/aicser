'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { BookOpen, Copy, Folder, Plus, Trash2, Upload, Users } from 'lucide-react';
import { notify } from '@/lib/ui/notify';
import { AicserUi, AicserUiInline } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Empty } from '@/components/aicser-ui/empty';
import { DashboardPageEmpty, DashboardPageLoading } from '@/components/layout/DashboardPageShell';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { useProjectStore } from '@/stores/useProjectStore';
import { AssetFilterBar, filterAssets, type AssetScope } from '@/components/assets/AssetFilterBar';
import { FolderFilter, MoveToFolderModal, inFolderView, useProjectFolders, type FolderView } from '@/components/assets/Folders';
import { notebookService, type NotebookSummary } from '@/services/notebookService';
import { templateCells } from './templates';
import { PackagesButton } from './components/PackagesDialog';
import { friendlyError } from '@/utils/friendlyError';
import './notebooks.css';

function NotebooksList() {
  const t = useTranslations('notebooks');
  const format = useFormatter();
  const tErr = useTranslations('friendly_error');
  const tf = useTranslations('folders');
  const message = notify;
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [items, setItems] = useCachedState<NotebookSummary[] | null>(`notebooks:${projectId ?? ''}`, null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<AssetScope>('all');
  // The project's folders (shared with its other assets) and the one in view.
  const { folders, reload: reloadFolders } = useProjectFolders(projectId ? String(projectId) : null);
  const [folderView, setFolderView] = useState<FolderView>('all');
  const [moving, setMoving] = useState<NotebookSummary | null>(null);
  const shown = useMemo(
    () => (items ? inFolderView(filterAssets(items, query, scope), folderView, folders) : []),
    [items, query, scope, folderView, folders],
  );

  const load = useCallback(async () => {
    try {
      const res = await notebookService.list(projectId ? String(projectId) : null);
      setItems(res.items);
    } catch (err) {
      setItems([]);
      message.error(friendlyError(err, t('load_failed')));
    }
  }, [projectId, message, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const undoDelete = useCallback(
    (id: string) => {
      message.open({
        type: 'info',
        key: 'nb-deleted',
        duration: 8,
        content: (
          <span>
            {t('notebook_deleted')}{' '}
            <AicserUiInline>
              <Button variant="link" size="sm" onClick={async () => { try { await notebookService.restore(id); message.destroy('nb-deleted'); void load(); } catch (err) { message.error(friendlyError(err, tErr('restore_failed'))); } }}>
                {t('undo')}
              </Button>
            </AicserUiInline>
          </span>
        ),
      });
    },
    [message, t, load],
  );

  // Deleting from inside a notebook comes back here with ?deleted= so it can be undone.
  useEffect(() => {
    const deleted = searchParams?.get('deleted');
    if (deleted) {
      undoDelete(deleted);
      router.replace('/notebooks');
    }
  }, [searchParams, undoDelete, router]);

  const create = async (key: 'blank' | 'explore' | 'python' | 'features') => {
    setBusy(true);
    try {
      const nb = await notebookService.create({
        title: t(`tpl_${key}_title`),
        cells: templateCells(key, t),
        project_id: projectId ? String(projectId) : null,
      });
      router.push(`/notebooks/${nb.id}`);
    } catch (err) {
      message.error(friendlyError(err, t('create_failed')));
      setBusy(false);
    }
  };

  const importFile = async (file: File) => {
    if (file.size > 8 * 1024 * 1024) {
      message.error(t('import_too_large'));
      return;
    }
    setBusy(true);
    try {
      const doc = JSON.parse(await file.text());
      const nb = await notebookService.importIpynb(doc, file.name.replace(/\.ipynb$/i, ''), projectId ? String(projectId) : null);
      router.push(`/notebooks/${nb.id}`);
    } catch (err) {
      message.error(err instanceof SyntaxError ? t('import_not_json') : friendlyError(err, t('import_failed')));
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await notebookService.remove(id);
    } catch (err) {
      message.error(friendlyError(err, tErr('delete_failed')));
      return;
    }
    setItems((prev) => (prev ?? []).filter((n) => n.id !== id));
    undoDelete(id);
  };

  return (
    <DashboardPageShell className="notebooks-page">
      <DashboardPageHeader
        title={t('title')}
        description={t('subtitle')}
        extra={
          <AicserUi>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".ipynb,application/x-ipynb+json,application/json"
                hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }}
              />
              <PackagesButton />
              <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}><Upload />{t('import')}</Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button disabled={busy}>
                    {busy ? <Spinner /> : <Plus />}
                    {t('new')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {(['blank', 'explore', 'python', 'features'] as const).map((k) => (
                    <DropdownMenuItem key={k} onSelect={() => void create(k)}>
                      <span>
                        <span className="block">{t(`tpl_${k}_title`)}</span>
                        <span className="block text-xs text-muted-foreground">{t(`tpl_${k}_desc`)}</span>
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </AicserUi>
        }
      />
      {items === null ? (
        <DashboardPageLoading />
      ) : items.length === 0 ? (
        <DashboardPageEmpty
          description={t('empty')}
          primaryAction={
            <div className="flex flex-wrap justify-center gap-2">
              {(['explore', 'python', 'blank'] as const).map((k) => (
                <Button key={k} variant={k === 'explore' ? 'default' : 'outline'} onClick={() => void create(k)} disabled={busy}>{t(`tpl_${k}_title`)}</Button>
              ))}
            </div>
          }
        />
      ) : (
        <>
        <AssetFilterBar
          query={query} onQuery={setQuery} scope={scope} onScope={setScope} placeholder={t('search_placeholder')}
          leading={<FolderFilter folders={folders} value={folderView} onChange={setFolderView}
            projectId={projectId ? String(projectId) : null} onFoldersChanged={reloadFolders} />}
        />
        {shown.length === 0 ? (
          <AicserUi><Empty description={t('no_match')} /></AicserUi>
        ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((nb) => (
            <AicserUi key={nb.id}>
              <Card className="nb-card">
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/notebooks/${nb.id}`} className="nb-card__title font-medium">{nb.title}</Link>
                    <div className="flex items-center">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button size="icon-sm" variant="ghost" aria-label={t('duplicate')}
                            onClick={async () => { try { const c = await notebookService.duplicate(nb.id); router.push(`/notebooks/${c.id}`); } catch (err) { message.error(friendlyError(err, tErr('duplicate_failed'))); } }}><Copy /></Button>
                        </TooltipTrigger>
                        <TooltipContent>{t('duplicate')}</TooltipContent>
                      </Tooltip>
                      {nb.is_owner ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button size="icon-sm" variant="ghost" aria-label={tf('move_to_folder')} onClick={() => setMoving(nb)}><Folder /></Button>
                          </TooltipTrigger>
                          <TooltipContent>{tf('move_to_folder')}</TooltipContent>
                        </Tooltip>
                      ) : null}
                      {nb.is_owner ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button size="icon-sm" variant="ghost" aria-label={t('delete')} onClick={() => void remove(nb.id)}><Trash2 /></Button>
                          </TooltipTrigger>
                          <TooltipContent>{t('delete')}</TooltipContent>
                        </Tooltip>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                    <span>{t('cells_count', { count: nb.cell_count })}</span>
                    {nb.updated_at ? <span>· {format.dateTime(new Date(nb.updated_at), { dateStyle: 'medium' })}</span> : null}
                    {nb.visibility === 'project' ? <Badge variant="secondary"><Users />{t('shared')}</Badge> : null}
                    {!nb.is_owner ? <Badge variant="outline">{t('view_only')}</Badge> : null}
                  </div>
                </CardContent>
              </Card>
            </AicserUi>
          ))}
        </div>
        )}
        </>
      )}
      <MoveToFolderModal
        open={moving !== null}
        onClose={() => setMoving(null)}
        folders={folders}
        assetType="notebook"
        assetId={moving?.id ?? null}
        currentFolderId={moving?.folder_id}
        projectId={projectId ? String(projectId) : null}
        onMoved={(folderId) => setItems((prev) => (prev ?? []).map((x) => (x.id === moving?.id ? { ...x, folder_id: folderId } : x)))}
      />
    </DashboardPageShell>
  );
}

export default function NotebooksPage() {
  return (
    <Suspense fallback={<DashboardPageLoading />}>
      <NotebooksList />
    </Suspense>
  );
}
