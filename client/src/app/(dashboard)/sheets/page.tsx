'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Copy, Folder, Plus, Table2, Trash2, Upload, Users } from 'lucide-react';
import { notify } from '@/lib/ui/notify';
import { AicserUi, AicserUiInline } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Empty } from '@/components/aicser-ui/empty';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { useProjectStore } from '@/stores/useProjectStore';
import { AssetFilterBar, filterAssets, type AssetScope } from '@/components/assets/AssetFilterBar';
import { FolderFilter, MoveToFolderModal, inFolderView, useProjectFolders, type FolderView } from '@/components/assets/Folders';
import { workbookService, type WorkbookSummary } from '@/services/workbookService';
import './sheets.css';

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function WorkbooksList() {
  const t = useTranslations('sheets');
  const tf = useTranslations('folders');
  const message = notify;
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [items, setItems] = useCachedState<WorkbookSummary[] | null>(`sheets:${projectId ?? ''}`, null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<AssetScope>('all');
  // The project's folders (shared with its other assets) and the one in view.
  const { folders, reload: reloadFolders } = useProjectFolders(projectId ? String(projectId) : null);
  const [folderView, setFolderView] = useState<FolderView>('all');
  const [moving, setMoving] = useState<WorkbookSummary | null>(null);
  const shown = useMemo(
    () => (items ? inFolderView(filterAssets(items, query, scope), folderView, folders) : []),
    [items, query, scope, folderView, folders],
  );

  const load = useCallback(async () => {
    try {
      setItems((await workbookService.list(projectId ? String(projectId) : null)).items);
    } catch (err) {
      setItems([]);
      message.error(err instanceof Error ? err.message : t('load_failed'));
    }
  }, [projectId, message, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const undoDelete = useCallback((id: string) => {
    message.open({
      type: 'info',
      key: 'wb-deleted',
      duration: 8,
      content: (
        <span>
          {t('sheet_deleted')}{' '}
          <AicserUiInline>
            <Button variant="link" size="sm" onClick={async () => { await workbookService.restore(id); message.destroy('wb-deleted'); void load(); }}>
              {t('undo')}
            </Button>
          </AicserUiInline>
        </span>
      ),
    });
  }, [message, t, load]);

  useEffect(() => {
    const deleted = searchParams?.get('deleted');
    if (deleted) {
      undoDelete(deleted);
      router.replace('/sheets');
    }
  }, [searchParams, undoDelete, router]);

  const [templates, setTemplates] = useState<{ key: string; name: string; group: string; description: string }[]>([]);
  useEffect(() => { workbookService.templates().then(setTemplates).catch(() => setTemplates([])); }, []);
  const create = async (template?: { key: string; name: string }) => {
    setBusy(true);
    try {
      const wb = await workbookService.create({ title: template ? template.name : t('untitled'), project_id: projectId ? String(projectId) : null,
        timezone: browserZone(), template: template?.key });
      router.push(`/sheets/${wb.id}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('create_failed'));
      setBusy(false);
    }
  };

  const importFile = async (file: File) => {
    if (!/\.(xlsx|xlsm)$/i.test(file.name)) {
      message.error(t('import_only_xlsx'));
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      message.error(t('import_too_large'));
      return;
    }
    setBusy(true);
    try {
      const wb = await workbookService.importXlsx(file, projectId ? String(projectId) : null, undefined, browserZone());
      if (wb.neutralized) message.warning(t('import_neutralized', { n: wb.neutralized }));
      // Macros never run here: say they weren't brought over, and that the Agent can explain or rebuild them.
      if (wb.macros?.length) message.info(t('import_macros', { n: wb.macros.length }), 8);
      router.push(`/sheets/${wb.id}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('import_failed'));
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    await workbookService.remove(id);
    setItems((prev) => (prev ?? []).filter((w) => w.id !== id));
    undoDelete(id);
  };

  return (
    <DashboardPageShell className="sheets-page">
      <DashboardPageHeader
        icon={<Table2 className="size-4" />}
        title={t('title')}
        description={t('subtitle')}
        extra={
          <AicserUi>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={fileRef} type="file" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12" hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
              <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}><Upload />{t('import_xlsx')}</Button>
              <Button disabled={busy} onClick={() => void create()}>{busy ? <Spinner /> : <Plus />}{t('new')}</Button>
            </div>
          </AicserUi>
        }
      />
      {templates.length ? (
        // Start from a common sheet: structure and working formulas, no data (built by the server's engine).
        <section className="wb-templates" aria-label={t('start_from')}>
          {[...new Set(templates.map((x) => x.group))].map((group) => (
            <div key={group} className="wb-template-group">
              <span className="wb-template-group__label text-sm text-muted-foreground">{group}</span>
              <div className="wb-template-grid">
                {templates.filter((x) => x.group === group).map((x) => (
                  <button key={x.key} type="button" className="wb-template" disabled={busy} onClick={() => void create(x)}>
                    <span className="font-semibold">{x.name}</span>
                    <span className="wb-template__desc text-sm text-muted-foreground">{x.description}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : null}
      {items === null ? (
        <AicserUi><div className="wb-loading"><Spinner className="size-5" /></div></AicserUi>
      ) : items.length === 0 ? (
        <AicserUi>
          <Card>
            <CardContent>
              <Empty
                description={t('empty')}
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={() => void create()} disabled={busy}><Plus />{t('new')}</Button>
                    <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}><Upload />{t('import_xlsx')}</Button>
                  </div>
                }
              />
            </CardContent>
          </Card>
        </AicserUi>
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
          {shown.map((wb) => (
            <AicserUi key={wb.id}>
              <Card>
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/sheets/${wb.id}`} className="wb-card__title font-medium">{wb.title}</Link>
                    <div className="flex items-center">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button size="icon-sm" variant="ghost" aria-label={t('duplicate')}
                            onClick={async () => { const c = await workbookService.duplicate(wb.id); router.push(`/sheets/${c.id}`); }}><Copy /></Button>
                        </TooltipTrigger>
                        <TooltipContent>{t('duplicate')}</TooltipContent>
                      </Tooltip>
                      {wb.is_owner ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button size="icon-sm" variant="ghost" aria-label={tf('move_to_folder')} onClick={() => setMoving(wb)}><Folder /></Button>
                          </TooltipTrigger>
                          <TooltipContent>{tf('move_to_folder')}</TooltipContent>
                        </Tooltip>
                      ) : null}
                      {wb.is_owner ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button size="icon-sm" variant="ghost" aria-label={t('delete')} onClick={() => void remove(wb.id)}><Trash2 /></Button>
                          </TooltipTrigger>
                          <TooltipContent>{t('delete')}</TooltipContent>
                        </Tooltip>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                    {wb.range_count ? <span>{t('ranges_count', { count: wb.range_count })}</span> : null}
                    {wb.updated_at ? <span>{new Date(wb.updated_at).toLocaleDateString()}</span> : null}
                    {wb.visibility === 'project' ? <Badge variant="secondary"><Users />{t('shared')}</Badge> : null}
                    {!wb.is_owner ? <Badge variant="outline">{t('view_only')}</Badge> : null}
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
        assetType="sheet"
        assetId={moving?.id ?? null}
        currentFolderId={moving?.folder_id}
        projectId={projectId ? String(projectId) : null}
        onMoved={(folderId) => setItems((prev) => (prev ?? []).map((x) => (x.id === moving?.id ? { ...x, folder_id: folderId } : x)))}
      />
    </DashboardPageShell>
  );
}

export default function WorkbooksPage() {
  return (
    <Suspense fallback={<AicserUi><div className="wb-loading"><Spinner className="size-5" /></div></AicserUi>}>
      <WorkbooksList />
    </Suspense>
  );
}
