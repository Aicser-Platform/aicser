'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ellipsis, Files, Folder as FolderIcon, FolderPlus, Inbox, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { notify } from '@/lib/ui/notify';
import { dialog } from '@/lib/ui/dialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Combobox, type ComboboxOption } from '@/components/aicser-ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { folderAndDescendants, folderService, folderTree, type Folder, type FolderAsset, type FolderNode } from '@/services/folderService';

/** What a list shows: every item, the unfiled ones, or one folder (with its subfolders). */
export type FolderView = 'all' | 'unfiled' | string;

const ALL = '__all__';
const UNFILED = '__unfiled__';

/** The current project's folder tree (shared by every asset type), with a reload. */
export function useProjectFolders(projectId?: string | null) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const reload = useCallback(async () => {
    try {
      setFolders(await folderService.list(projectId));
    } catch {
      setFolders([]);
    }
  }, [projectId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { folders, reload };
}

/** Keep the items in view for the chosen folder. */
export function inFolderView<T extends { folder_id?: string | null }>(items: T[], view: FolderView, folders: Folder[]): T[] {
  if (view === 'all') return items;
  if (view === 'unfiled') return items.filter((it) => !it.folder_id);
  const ids = folderAndDescendants(folders, view);
  return items.filter((it) => it.folder_id && ids.has(it.folder_id));
}

/** Flat choices for the searchable picker. Nested folders keep their path as a second line. */
function folderChoices(nodes: FolderNode[], parents: string[] = []): ComboboxOption[] {
  return nodes.flatMap((node) => {
    const option: ComboboxOption = {
      value: node.value,
      label: node.title,
      description: parents.length ? parents.join(' / ') : undefined,
      icon: <FolderIcon />,
    };
    return [option, ...folderChoices(node.children ?? [], [...parents, node.title])];
  });
}

/** A small name dialog. Resolves the trimmed name, or null when dismissed. */
function useFolderNameDialog(okLabel: string, cancelLabel: string) {
  const resolveRef = useRef<((name: string | null) => void) | null>(null);
  const [state, setState] = useState<null | { title: string; placeholder: string; value: string }>(null);

  const ask = (title: string, placeholder: string, initial = '') =>
    new Promise<string | null>((resolve) => {
      resolveRef.current = resolve;
      setState({ title, placeholder, value: initial });
    });

  const finish = (name: string | null) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setState(null);
    resolve?.(name);
  };

  const nameDialog = (
    <Dialog open={state !== null} onOpenChange={(open) => { if (!open) finish(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{state?.title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            finish(state?.value.trim() || null);
          }}
        >
          <Input
            autoFocus
            value={state?.value ?? ''}
            placeholder={state?.placeholder}
            aria-label={state?.placeholder}
            maxLength={120}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setState((current) => (current ? { ...current, value: e.target.value } : current))}
          />
          <DialogFooter className="mt-4">
            <Button variant="outline" type="button" onClick={() => finish(null)}>{cancelLabel}</Button>
            <Button type="submit">{okLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return { ask, nameDialog };
}

/**
 * Folder filter for a project library, with New folder and (for the chosen folder) Rename and
 * Delete. Folders are the project's, so a folder made here also appears for its other assets.
 */
export function FolderFilter({
  folders, value, onChange, projectId, onFoldersChanged, canEdit = true,
}: {
  folders: Folder[];
  value: FolderView;
  onChange: (v: FolderView) => void;
  projectId?: string | null;
  onFoldersChanged: () => void | Promise<void>;
  canEdit?: boolean;
}) {
  const t = useTranslations('folders');
  const tc = useTranslations('common');
  const message = notify;
  const { ask, nameDialog } = useFolderNameDialog(tc('ok'), tc('cancel'));
  const tree = useMemo(() => folderTree(folders), [folders]);
  const current = value !== 'all' && value !== 'unfiled' ? folders.find((f) => f.id === value) : undefined;
  const options = useMemo<ComboboxOption[]>(() => [
    { value: ALL, label: t('all_items'), icon: <Files /> },
    { value: UNFILED, label: t('unfiled'), icon: <Inbox /> },
    ...folderChoices(tree).map((option) => ({ ...option, group: t('folder_group') })),
  ], [t, tree]);

  const create = async () => {
    const name = await ask(current ? t('new_subfolder_in', { name: current.name }) : t('new_folder'), t('folder_name'));
    if (!name) return;
    try {
      const f = await folderService.create(name, projectId, current?.id ?? null);
      await onFoldersChanged();
      onChange(f.id);
      message.success(t('created', { name: f.name }));
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('failed'));
    }
  };
  const rename = async () => {
    if (!current) return;
    const name = await ask(t('rename_folder'), t('folder_name'), current.name);
    if (!name || name === current.name) return;
    try {
      await folderService.rename(current.id, name, projectId);
      await onFoldersChanged();
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('failed'));
    }
  };
  const remove = () => {
    if (!current) return;
    dialog.confirm({
      title: t('delete_title', { name: current.name }),
      content: t('delete_body'),
      okText: t('delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await folderService.remove(current.id, projectId);
          onChange('all');
          await onFoldersChanged();
        } catch (err) {
          message.error(err instanceof Error ? err.message : t('failed'));
        }
      },
    });
  };

  const selected = value === 'all' ? ALL : value === 'unfiled' ? UNFILED : value;

  return (
    <AicserUi>
      <div className="flex flex-wrap items-center gap-1.5">
        <Combobox
          value={selected}
          onChange={(v) => onChange(v === ALL ? 'all' : v === UNFILED ? 'unfiled' : v)}
          options={options}
          aria-label={t('folder')}
          searchPlaceholder={t('search')}
          className="w-52"
        />
        {canEdit ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" size="icon" onClick={() => void create()} aria-label={t('new_folder')}>
                <FolderPlus />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{current ? t('new_subfolder_in', { name: current.name }) : t('new_folder')}</TooltipContent>
          </Tooltip>
        ) : null}
        {canEdit && current ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label={t('folder_actions')}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void rename()}>
                <Pencil /> {t('rename')}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={remove}>
                <Trash2 /> {t('delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {nameDialog}
    </AicserUi>
  );
}

/** "Move to folder" for one asset: pick a folder of its project (or none). */
export function MoveToFolderModal({
  open, onClose, folders, assetType, assetId, currentFolderId, projectId, onMoved,
}: {
  open: boolean;
  onClose: () => void;
  folders: Folder[];
  assetType: FolderAsset;
  assetId: string | null;
  currentFolderId?: string | null;
  projectId?: string | null;
  onMoved: (folderId: string | null) => void;
}) {
  const t = useTranslations('folders');
  const tc = useTranslations('common');
  const message = notify;
  const [target, setTarget] = useState<string>(UNFILED);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setTarget(currentFolderId || UNFILED);
  }, [open, currentFolderId]);
  const tree = useMemo(() => folderTree(folders), [folders]);
  const options = useMemo<ComboboxOption[]>(() => [
    { value: UNFILED, label: t('no_folder'), icon: <Inbox /> },
    ...folderChoices(tree).map((option) => ({ ...option, group: t('folder_group') })),
  ], [t, tree]);

  const move = async () => {
    if (!assetId) return;
    setBusy(true);
    try {
      const folderId = target === UNFILED ? null : target;
      await folderService.file(assetType, assetId, folderId, projectId);
      onMoved(folderId);
      message.success(folderId ? t('moved', { name: folders.find((f) => f.id === folderId)?.name ?? '' }) : t('moved_out'));
      onClose();
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('move_to_folder')}</DialogTitle>
        </DialogHeader>
        <Combobox
          value={target}
          onChange={setTarget}
          options={options}
          aria-label={t('folder')}
          searchPlaceholder={t('search')}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>{tc('cancel')}</Button>
          <Button onClick={() => void move()} disabled={busy || !assetId}>{t('move')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
