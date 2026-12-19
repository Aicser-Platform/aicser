'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import Link from 'next/link';
import { TemplateGallery } from '@/components/office/TemplateGallery';
import { FileTypeIcon } from '@/components/office/FileTypeIcon';
import { OfficeEmptyState } from '@/components/office/OfficeEmptyState';
import { OfficeListPage } from '@/components/office/OfficeListPage';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { Copy, Folder, Trash2, Users } from 'lucide-react';
import { notify } from '@/lib/ui/notify';
import { AicserUi, AicserUiInline } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { useProjectStore } from '@/stores/useProjectStore';
import { filterAssets, type AssetScope } from '@/components/assets/AssetFilterBar';
import { FolderFilter, MoveToFolderModal, inFolderView, useProjectFolders, type FolderView } from '@/components/assets/Folders';
import { workbookService, type WorkbookSummary } from '@/services/workbookService';
import { friendlyError } from '@/utils/friendlyError';
import './sheets.css';

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function WorkbooksList() {
  const tErr = useTranslations('friendly_error');
  const t = useTranslations('sheets');
  const tOffice = useTranslations('office_files');
  const tf = useTranslations('folders');
  const taf = useTranslations('asset_filter');
  const format = useFormatter();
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
      message.error(friendlyError(err, t('load_failed')));
    }
  }, [projectId, message, t, setItems]);

  useEffect(() => {
    void load();
  }, [load]);

  const undoDelete = useCallback(
    (id: string) => {
      message.open({
        type: 'info',
        key: 'wb-deleted',
        duration: 8,
        content: (
          <span>
            {t('sheet_deleted')}{' '}
            <AicserUiInline>
              <Button
                variant="link"
                size="sm"
                onClick={async () => {
                  try {
                    await workbookService.restore(id);
                    message.destroy('wb-deleted');
                    void load();
                  } catch (err) {
                    message.error(friendlyError(err, tErr('restore_failed')));
                  }
                }}
              >
                {t('undo')}
              </Button>
            </AicserUiInline>
          </span>
        ),
      });
    },
    [message, t, tErr, load],
  );

  useEffect(() => {
    const deleted = searchParams?.get('deleted');
    if (deleted) {
      undoDelete(deleted);
      router.replace('/sheets');
    }
  }, [searchParams, undoDelete, router]);

  const [templates, setTemplates] = useState<{ key: string; name: string; group: string; description: string }[]>([]);
  useEffect(() => {
    workbookService.templates().then(setTemplates).catch(() => setTemplates([]));
  }, []);

  const create = async (template?: { key: string; name: string }) => {
    setBusy(true);
    try {
      const wb = await workbookService.create({
        title: template ? template.name : t('untitled'),
        project_id: projectId ? String(projectId) : null,
        timezone: browserZone(),
        template: template?.key,
      });
      router.push(`/sheets/${wb.id}`);
    } catch (err) {
      message.error(friendlyError(err, t('create_failed')));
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
      message.error(friendlyError(err, t('import_failed')));
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await workbookService.remove(id);
      setItems((prev) => (prev ?? []).filter((w) => w.id !== id));
      undoDelete(id);
    } catch (err) {
      message.error(friendlyError(err, tErr('delete_failed')));
    }
  };

  const hasItems = (items?.length ?? 0) > 0;

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importFile(f);
          e.target.value = '';
        }}
      />
      <OfficeListPage
        fileType="sheet"
        title={t('title')}
        subtitle={t('subtitle')}
        noun={t('title').toLowerCase()}
        importLabel={t('import_xlsx')}
        newLabel={t('new')}
        onImport={(file) => {
          if (file) void importFile(file);
          else fileRef.current?.click();
        }}
        onNew={() => void create()}
        importDisabled={busy}
        newDisabled={busy}
        acceptedExtensions={['.xlsx', '.xlsm']}
        extensionLabel=".xlsx"
        onDropWrongFile={(ext) => message.error(tOffice('drop_wrong_file', { extension: ext }))}
        templates={
          templates.length ? (
            <TemplateGallery
              templates={templates}
              disabled={busy}
              onPick={(x) => void create(x)}
              label={t('start_from')}
              startFrom={t('start_from')}
            />
          ) : null
        }
        search={query}
        onSearchChange={setQuery}
        searchPlaceholder={t('search_placeholder')}
        searchDisabled={!hasItems}
        toolbar={
          hasItems ? (
            <div className="flex flex-wrap items-center gap-2">
              <FolderFilter
                folders={folders}
                value={folderView}
                onChange={setFolderView}
                projectId={projectId ? String(projectId) : null}
                onFoldersChanged={reloadFolders}
              />
              <Segmented
                aria-label={taf('all')}
                value={scope}
                onChange={(v) => setScope(v as AssetScope)}
                options={[
                  { value: 'all', label: taf('all') },
                  { value: 'mine', label: taf('mine') },
                  { value: 'shared', label: taf('shared') },
                ]}
              />
            </div>
          ) : null
        }
        loading={items === null}
        isEmpty={shown.length === 0}
        emptyState={
          <OfficeEmptyState
            fileType="sheet"
            title={
              hasItems
                ? t('no_match')
                : tOffice('empty', {
                    title: t('title').toLowerCase(),
                    importLabel: t('import_xlsx').toLowerCase(),
                    extension: '.xlsx',
                  })
            }
            importLabel={t('import_xlsx')}
            newLabel={t('new')}
            onImport={() => fileRef.current?.click()}
            onNew={() => void create()}
            importDisabled={busy}
            newDisabled={busy}
            dropHint={!hasItems ? tOffice('drop_hint', { extension: '.xlsx', noun: tOffice('noun_sheet') }) : undefined}
          />
        }
      >
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-4" aria-label={t('title')}>
          {shown.map((wb) => (
            <li key={wb.id}>
              <Card className="gap-2 py-4">
                <CardContent className="flex items-start gap-3 px-4">
                  <FileTypeIcon type="sheet" />
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex items-start gap-2">
                      <Link
                        href={`/sheets/${wb.id}`}
                        className="min-w-0 flex-1 truncate text-sm font-medium text-primary-active hover:underline"
                      >
                        {wb.title}
                      </Link>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t('duplicate')}
                            onClick={async () => {
                              try {
                                const c = await workbookService.duplicate(wb.id);
                                router.push(`/sheets/${c.id}`);
                              } catch (err) {
                                message.error(friendlyError(err, tErr('duplicate_failed')));
                              }
                            }}
                          >
                            <Copy />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t('duplicate')}</TooltipContent>
                      </Tooltip>
                      {wb.is_owner ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={tf('move_to_folder')}
                              onClick={() => setMoving(wb)}
                            >
                              <Folder />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{tf('move_to_folder')}</TooltipContent>
                        </Tooltip>
                      ) : null}
                      {wb.is_owner ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              className="text-destructive"
                              aria-label={t('delete')}
                              onClick={() => void remove(wb.id)}
                            >
                              <Trash2 />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{t('delete')}</TooltipContent>
                        </Tooltip>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {wb.range_count ? <span>{t('ranges_count', { count: wb.range_count })}</span> : null}
                      {wb.updated_at ? <span>{format.dateTime(new Date(wb.updated_at), { dateStyle: 'medium' })}</span> : null}
                      {wb.visibility === 'project' ? (
                        <Badge variant="secondary">
                          <Users />
                          {t('shared')}
                        </Badge>
                      ) : null}
                      {!wb.is_owner ? <Badge variant="outline">{t('view_only')}</Badge> : null}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      </OfficeListPage>

      <MoveToFolderModal
        open={moving !== null}
        onClose={() => setMoving(null)}
        folders={folders}
        assetType="sheet"
        assetId={moving?.id ?? null}
        currentFolderId={moving?.folder_id}
        projectId={projectId ? String(projectId) : null}
        onMoved={(folderId) =>
          setItems((prev) => (prev ?? []).map((x) => (x.id === moving?.id ? { ...x, folder_id: folderId } : x)))
        }
      />
    </>
  );
}

export default function WorkbooksPage() {
  return (
    <Suspense
      fallback={
        <AicserUi>
          <div className="wb-loading">
            <Spinner className="size-5" />
          </div>
        </AicserUi>
      }
    >
      <WorkbooksList />
    </Suspense>
  );
}
