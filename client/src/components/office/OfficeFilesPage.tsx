'use client';

import { DesignPicker, useOfficeDesign } from '@/components/office/DesignPicker';
import { designFile } from '@/lib/office/design';
import { TemplateGallery } from './TemplateGallery';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Trash2, UserRound } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { type ReactNode, useDeferredValue, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import type { FileType } from '@/lib/office/fileTypes';
import type { OfficeFileSummary, OfficeStore } from '@/lib/office/store';
import { useProjectStore } from '@/stores/useProjectStore';
import { ApprovalsPanel } from './ApprovalsPanel';
import { FileTypeIcon } from './FileTypeIcon';
import { OfficeEmptyState } from './OfficeEmptyState';
import { OfficeListPage } from './OfficeListPage';
import { useFriendlyMessage } from '@/utils/friendlyError';


type NewFile<Body> = { title: string; body: Body; meta?: Record<string, unknown> };

export interface OfficeFilesPageProps<Body> {
  store: OfficeStore<Body>;
  /** Singular, lower case ("document"); the list's label is `title`. */
  noun: string;
  title: string;
  subtitle?: string;
  /** Icon and colour of the cards and header. */
  fileType: FileType;
  /** Makes a new, empty file. */
  blank: () => NewFile<Body>;
  /** Opens a Word / PowerPoint file: from the picker, or a file dropped on the page (null = cancelled). */
  importFile: {
    label: string;
    /** File extension accepted by drag and drop (e.g. "docx"). */
    extension: string;
    run: (file?: File) => Promise<NewFile<Body> | null>;
  };
  open: (id: string) => void;
  /** e.g. "12 slides" for a card. */
  details?: (item: OfficeFileSummary) => string | null;
  /** `?deleted=<id>`: deleted from inside the editor, so the list offers Undo. */
  deleted?: string | null;
  clearDeleted: () => void;
  /** `?review=1` (from an approval notice): show and scroll to the shares waiting for approval. */
  review?: boolean;
  /** More ways to start, beside Open and New (e.g. Report with Aicser). */
  headerActions?: ReactNode;
  /** Starting points shown above the list ("Start from"). */
  templates?: { key: string; name: string; description: string; group?: string; make: () => NewFile<Body> }[];
}

/** Docs / Slides list: search, new, open a Word or PowerPoint file, copy, delete (with Undo). Per project. */
export function OfficeFilesPage<Body>(props: Readonly<OfficeFilesPageProps<Body>>) {
  const message = useFriendlyMessage();
  const { store, noun, title, subtitle, open } = props;
  const t = useTranslations('office_files');
  const format = useFormatter();
  const rawProject = useProjectStore((s) => s.currentProjectId);
  const projectId = rawProject === null || rawProject === undefined ? null : String(rawProject);
  const [search, setSearch] = useState('');
  const needle = useDeferredValue(search.trim().toLowerCase());
  const queryClient = useQueryClient();
  const queryKey = ['office-files', store.kind, projectId];
  const list = useQuery({
    queryKey,
    queryFn: () => store.list(projectId),
    // Editors autosave titles: the list rereads whenever it is shown.
    staleTime: 0,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['office-files', store.kind] });

  const { value: design } = useOfficeDesign();
  const create = useMutation({
    mutationFn: async (make?: () => NewFile<Body>) => {
      const made = (make ?? props.blank)();
      return store.create({ ...made, body: designFile(made.body, design, made.title) }, projectId);
    },
    onSuccess: (item) => open(item.id),
    onError: (error) => toast.error(t('create_failed', { noun, error: message(error) })),
  });

  const importing = useMutation({
    mutationFn: async (file?: File) => {
      const converted = await props.importFile.run(file);
      if (!converted) return null;
      return store.create(converted, projectId);
    },
    onSuccess: (item) => item && open(item.id),
    onError: (error) => toast.error(t('open_failed', { error: message(error) })),
  });

  const offerUndo = (id: string) =>
    toast(t('deleted', { noun: `${noun[0]?.toUpperCase()}${noun.slice(1)}` }), {
      id: `${store.kind}-deleted-${id}`,
      action: {
        label: t('undo'),
        onClick: () =>
          void store.restore(id).then(
            () => void refresh(),
            (e: unknown) => toast.error(message(e)),
          ),
      },
    });
  const shownUndoRef = useRef<string | null>(null);
  const { deleted, clearDeleted } = props;
  useEffect(() => {
    if (!deleted || shownUndoRef.current === deleted) return;
    shownUndoRef.current = deleted;
    offerUndo(deleted);
    clearDeleted();
    // offerUndo only reads stable values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleted, clearDeleted]);

  const items = (list.data ?? []).filter((item) => item.title.toLowerCase().includes(needle));
  const extension = `.${props.importFile.extension}`;
  const newLabel = t('new_item', { noun });

  return (
    <OfficeListPage
      fileType={props.fileType}
      title={title}
      subtitle={subtitle}
      noun={noun}
      headerActions={
        <>
          {props.headerActions}
          {(noun === 'presentation' || noun === 'document') && <DesignPicker inHeader />}
        </>
      }
      importLabel={props.importFile.label}
      newLabel={newLabel}
      onImport={(file) => importing.mutate(file)}
      onNew={() => create.mutate(undefined)}
      importDisabled={importing.isPending}
      newDisabled={create.isPending}
      acceptedExtensions={[extension]}
      extensionLabel={extension}
      onDropWrongFile={(ext) => toast.error(t('drop_wrong_file', { extension: ext }))}
      templates={
        props.templates?.length ? (
          <TemplateGallery
            templates={props.templates}
            disabled={create.isPending}
            onPick={(tpl) => create.mutate(tpl.make)}
          />
        ) : null
      }
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder={t('search', { title: title.toLowerCase() })}
      searchDisabled={!(list.data?.length)}
      afterSearch={<ApprovalsPanel kind={store.kind} focus={props.review} />}
      loading={list.isLoading}
      error={
        list.error ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm">
            {t('load_failed', { title, error: message(list.error) })}
            <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : null
      }
      isEmpty={items.length === 0}
      emptyState={
        <OfficeEmptyState
          fileType={props.fileType}
          title={
            search.trim()
              ? t('no_match', { title: title.toLowerCase() })
              : t('empty', { title: title.toLowerCase(), importLabel: props.importFile.label.toLowerCase(), extension })
          }
          importLabel={props.importFile.label}
          newLabel={newLabel}
          onImport={() => importing.mutate(undefined)}
          onNew={() => create.mutate(undefined)}
          importDisabled={importing.isPending}
          newDisabled={create.isPending}
          dropHint={!search.trim() ? t('drop_hint', { extension, noun }) : undefined}
        />
      }
    >
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-4" aria-label={title}>
        {items.map((item) => {
          const details = props.details?.(item);
          return (
            <li key={item.id}>
              <Card className="gap-2 py-4">
                <CardContent className="flex items-start gap-3 px-4">
                  <FileTypeIcon type={props.fileType} />
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        className="min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-sm font-medium text-primary-active hover:underline"
                        onClick={() => open(item.id)}
                      >
                        {item.title}
                      </button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('make_copy', { name: item.title })}
                        onClick={() =>
                          void store.duplicate(item.id).then(
                            (copy) => open(copy.id),
                            (e: unknown) => toast.error(message(e)),
                          )
                        }
                      >
                        <Copy />
                      </Button>
                      {item.isOwner && (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="text-destructive"
                          aria-label={t('delete_item', { name: item.title })}
                          onClick={() =>
                            void store.remove(item.id).then(
                              () => {
                                void refresh();
                                offerUndo(item.id);
                              },
                              (e: unknown) => toast.error(message(e)),
                            )
                          }
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                    <p className="m-0 flex items-center gap-1 text-xs text-muted-foreground">
                      {!item.isOwner && (
                        <span className="flex items-center gap-1">
                          <UserRound className="size-3.5" aria-hidden="true" />
                          {item.role === 'edit' ? t('shared_can_edit') : t('shared_view_only')} ·
                        </span>
                      )}
                      {item.updatedAt ? format.dateTime(new Date(item.updatedAt), { dateStyle: 'medium' }) : ''}
                      {details ? ` · ${details}` : ''}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>
    </OfficeListPage>
  );
}
