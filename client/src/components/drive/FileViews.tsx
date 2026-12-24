'use client';

import {
  Copy,
  Download,
  Eye,
  ExternalLink,
  Folder as FolderIcon,
  FolderInput,
  Gem,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
  UserRound,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { DragEvent, ReactNode } from 'react';
import { useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { touchedAt, type DriveFile } from '@/lib/drive/api';
import { KINDS } from '@/lib/drive/kinds';
import { cn } from '@/lib/ui/utils';
import type { Folder } from '@/services/folderService';
import { relativeTime } from './format';

export const DRAG_TYPE = 'application/x-aicser-drive';

export interface FileActions {
  open: (f: DriveFile, newTab?: boolean) => void;
  quickLook?: (f: DriveFile) => void;
  isSelected?: (f: DriveFile) => boolean;
  toggleSelect?: (f: DriveFile) => void;
  copyLink: (f: DriveFile) => void;
  moveTo: (f: DriveFile) => void;
  download: (f: DriveFile) => void;
  /** Keep a copy in a connected drive: null when this kind can't be synced. */
  sync: ((f: DriveFile) => void) | null;
  syncLocked: boolean;
  syncable: (f: DriveFile) => boolean;
}

export interface FolderActions {
  open: (f: Folder) => void;
  rename: (f: Folder) => void;
  moveTo: (f: Folder) => void;
  remove: (f: Folder) => void;
  /** Something was dropped on the folder (files, or another folder). */
  drop: (e: DragEvent, folderId: string | null) => void;
}

export function KindTile({ type, size = 'md' }: Readonly<{ type: DriveFile['type']; size?: 'md' | 'lg' }>) {
  const { icon: Icon, tile, label } = KINDS[type];
  return (
    <span
      role="img"
      aria-label={label}
      className={cn('flex shrink-0 items-center justify-center rounded-md', tile, size === 'lg' ? 'size-10' : 'size-8')}
    >
      <Icon className={size === 'lg' ? 'size-5' : 'size-4'} aria-hidden="true" />
    </span>
  );
}

function FileMenu({ file, actions }: Readonly<{ file: DriveFile; actions: FileActions }>) {
  const t = useTranslations('drive');
  const fmt = KINDS[file.type].formats[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t('actions_for', { name: file.name })} onClick={(e) => e.stopPropagation()}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        {actions.quickLook ? (
          <DropdownMenuItem onSelect={() => actions.quickLook?.(file)}>
            <Eye /> {t('quick_look')}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={() => actions.open(file)}>
          <ExternalLink /> {t('open')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.open(file, true)}>
          <ExternalLink /> {t('open_new_tab')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.copyLink(file)}>
          <Copy /> {t('copy_link')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {file.folder_type ? (
          <DropdownMenuItem onSelect={() => actions.moveTo(file)}>
            <FolderInput /> {t('move_to')}
          </DropdownMenuItem>
        ) : null}
        {fmt ? (
          <DropdownMenuItem onSelect={() => actions.download(file)}>
            <Download /> {t('download_as', { format: fmt.label })}
          </DropdownMenuItem>
        ) : null}
        {actions.sync && actions.syncable(file) ? (
          <DropdownMenuItem onSelect={() => actions.sync?.(file)}>
            <RefreshCw /> {t('keep_in_drive')}
            {actions.syncLocked ? <Gem className="ml-auto text-primary" aria-label={t('pro_feature')} /> : null}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FolderMenu({ folder, actions }: Readonly<{ folder: Folder; actions: FolderActions }>) {
  const t = useTranslations('drive');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t('actions_for', { name: folder.name })} onClick={(e) => e.stopPropagation()}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onSelect={() => actions.open(folder)}>
          <ExternalLink /> {t('open')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.rename(folder)}>
          <Pencil /> {t('rename')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.moveTo(folder)}>
          <FolderInput /> {t('move_to')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive" onSelect={() => actions.remove(folder)}>
          <Trash2 /> {t('delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const dragFile = (e: DragEvent, file: DriveFile) => {
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind: 'file', type: file.type, id: file.id }));
  e.dataTransfer.effectAllowed = 'move';
};
const dragFolder = (e: DragEvent, folder: Folder) => {
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind: 'folder', id: folder.id }));
  e.dataTransfer.effectAllowed = 'move';
};

/** A drop target that lights up while something is dragged over it. */
export function useDropTarget(onDrop: (e: DragEvent) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        setOver(false);
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        onDrop(e);
      },
    },
  };
}

/** "Bar chart", "Classification model", or the kind's name. */
export function kindText(file: DriveFile): string {
  const d = file.detail?.replace(/_/g, ' ').trim();
  if (d && (file.type === 'chart' || file.type === 'model')) {
    return `${d[0].toUpperCase()}${d.slice(1)} ${KINDS[file.type].label.toLowerCase()}`;
  }
  return KINDS[file.type].label;
}

function Meta({ file, location }: Readonly<{ file: DriveFile; location?: string | null }>) {
  const t = useTranslations('drive');
  const parts = [kindText(file), relativeTime(touchedAt(file))];
  if (location) parts.push(location);
  return (
    <span className="flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
      {file.mine === false ? <UserRound className="size-3 shrink-0" aria-label={t('shared_with_you')} /> : null}
      <span className="truncate">{parts.filter(Boolean).join(' · ')}</span>
    </span>
  );
}

export function FileCard({ file, actions, location }: Readonly<{ file: DriveFile; actions: FileActions; location?: string | null }>) {
  const t = useTranslations('drive');
  const selected = actions.isSelected?.(file) ?? false;
  return (
    <li
      className={cn(
        'group relative flex min-w-0 cursor-pointer flex-col gap-3 rounded-lg border bg-card p-3 transition-colors hover:border-primary/60 hover:bg-muted/40 focus-within:border-primary',
        selected && 'border-primary bg-primary/5'
      )}
      draggable={!!file.folder_type}
      onDragStart={(e) => dragFile(e, file)}
      onClick={(e) => {
        if (e.shiftKey && actions.toggleSelect) {
          e.preventDefault();
          actions.toggleSelect(file);
          return;
        }
        actions.open(file, e.metaKey || e.ctrlKey);
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          {actions.toggleSelect ? (
            <input
              type="checkbox"
              checked={selected}
              aria-label={t('select_item', { name: file.name })}
              className={cn(
                'size-4 cursor-pointer accent-primary transition-opacity',
                selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
              )}
              onClick={(e) => e.stopPropagation()}
              onChange={() => actions.toggleSelect?.(file)}
            />
          ) : null}
          <KindTile type={file.type} size="lg" />
        </div>
        <div className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
          <FileMenu file={file} actions={actions} />
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        <a
          href={file.open_url}
          className="truncate text-sm font-medium text-foreground no-underline hover:underline"
          title={file.name}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            actions.open(file, e.metaKey || e.ctrlKey);
          }}
        >
          {file.name}
        </a>
        <Meta file={file} location={location} />
      </div>
    </li>
  );
}

export function FolderCard({ folder, count, actions }: Readonly<{ folder: Folder; count: number; actions: FolderActions }>) {
  const t = useTranslations('drive');
  const drop = useDropTarget((e) => actions.drop(e, folder.id));
  return (
    <li
      className={cn(
        'group flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border bg-card px-3 py-2.5 transition-colors hover:bg-muted/40',
        drop.over && 'border-primary bg-primary/5'
      )}
      draggable
      onDragStart={(e) => dragFolder(e, folder)}
      onClick={() => actions.open(folder)}
      {...drop.props}
    >
      <FolderIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium" title={folder.name}>
          {folder.name}
        </span>
        <span className="text-xs text-muted-foreground">{t('items', { count })}</span>
      </span>
      <span className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
        <FolderMenu folder={folder} actions={actions} />
      </span>
    </li>
  );
}

export type SortKey = 'name' | 'touched';

export function FileTable({
  files,
  folders,
  counts,
  fileActions,
  folderActions,
  sort,
  onSort,
  locationOf,
}: Readonly<{
  files: DriveFile[];
  folders: Folder[];
  counts: Record<string, number>;
  fileActions: FileActions;
  folderActions: FolderActions;
  sort: SortKey;
  onSort: (s: SortKey) => void;
  locationOf?: (f: DriveFile) => string | null;
}>) {
  const t = useTranslations('drive');
  const head = (key: SortKey, label: string, className?: string) => (
    <th scope="col" className={cn('px-3 py-2 text-left font-medium', className)} aria-sort={sort === key ? (key === 'name' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-medium text-muted-foreground hover:text-foreground" onClick={() => onSort(key)}>
        {label}
        {sort === key ? (key === 'name' ? ' ↑' : ' ↓') : ''}
      </button>
    </th>
  );
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[36rem] border-collapse text-sm">
        <thead className="bg-muted/40 text-xs">
          <tr>
            {head('name', t('col_name'))}
            <th scope="col" className="hidden px-3 py-2 text-left font-medium text-muted-foreground md:table-cell">{t('col_kind')}</th>
            {locationOf ? <th scope="col" className="hidden px-3 py-2 text-left font-medium text-muted-foreground lg:table-cell">{t('col_location')}</th> : null}
            {head('touched', t('col_modified'), 'w-40')}
            <th scope="col" className="hidden w-32 px-3 py-2 text-left font-medium text-muted-foreground sm:table-cell">{t('col_owner')}</th>
            <th scope="col" className="w-12"><span className="sr-only">{t('col_actions')}</span></th>
          </tr>
        </thead>
        <tbody>
          {folders.map((folder) => (
            <FolderRow key={folder.id} folder={folder} count={counts[folder.id] ?? 0} actions={folderActions} wide={!!locationOf} />
          ))}
          {files.map((file) => {
            const selected = fileActions.isSelected?.(file) ?? false;
            return (
            <tr
              key={`${file.type}:${file.id}`}
              className={cn('group cursor-pointer border-t hover:bg-muted/40', selected && 'bg-primary/5')}
              draggable={!!file.folder_type}
              onDragStart={(e) => dragFile(e, file)}
              onClick={(e) => {
                if (e.shiftKey && fileActions.toggleSelect) {
                  e.preventDefault();
                  fileActions.toggleSelect(file);
                  return;
                }
                fileActions.open(file, e.metaKey || e.ctrlKey);
              }}
            >
              <td className="max-w-0 px-3 py-2">
                <span className="flex min-w-0 items-center gap-3">
                  {fileActions.toggleSelect ? (
                    <input
                      type="checkbox"
                      checked={selected}
                      aria-label={t('select_item', { name: file.name })}
                      className={cn(
                        'size-4 shrink-0 cursor-pointer accent-primary transition-opacity',
                        selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
                      )}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => fileActions.toggleSelect?.(file)}
                    />
                  ) : null}
                  <KindTile type={file.type} />
                  <a
                    href={file.open_url}
                    className="truncate font-medium text-foreground no-underline hover:underline"
                    title={file.name}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      fileActions.open(file, e.metaKey || e.ctrlKey);
                    }}
                  >
                    {file.name}
                  </a>
                </span>
              </td>
              <td className="hidden px-3 py-2 text-muted-foreground md:table-cell">{kindText(file)}</td>
              {locationOf ? <td className="hidden truncate px-3 py-2 text-muted-foreground lg:table-cell">{locationOf(file) ?? t('my_files')}</td> : null}
              <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{relativeTime(touchedAt(file))}</td>
              <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">
                {file.mine === false ? t('owner_shared') : file.mine ? t('owner_me') : '—'}
              </td>
              <td className="px-2 py-1 text-right">
                <FileMenu file={file} actions={fileActions} />
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FolderRow({ folder, count, actions, wide }: Readonly<{ folder: Folder; count: number; actions: FolderActions; wide: boolean }>) {
  const t = useTranslations('drive');
  const drop = useDropTarget((e) => actions.drop(e, folder.id));
  return (
    <tr
      className={cn('group cursor-pointer border-t hover:bg-muted/40', drop.over && 'bg-primary/5 outline outline-1 outline-primary')}
      draggable
      onDragStart={(e) => dragFolder(e, folder)}
      onClick={() => actions.open(folder)}
      {...drop.props}
    >
      <td className="max-w-0 px-3 py-2">
        <span className="flex min-w-0 items-center gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center">
            <FolderIcon className="size-5 text-muted-foreground" aria-hidden="true" />
          </span>
          <span className="truncate font-medium">{folder.name}</span>
        </span>
      </td>
      <td className="hidden px-3 py-2 text-muted-foreground md:table-cell">{t('items', { count })}</td>
      {wide ? <td className="hidden lg:table-cell" /> : null}
      <td className="px-3 py-2" />
      <td className="hidden sm:table-cell" />
      <td className="px-2 py-1 text-right">
        <FolderMenu folder={folder} actions={actions} />
      </td>
    </tr>
  );
}

export function Section({ title, action, children }: Readonly<{ title: string; action?: ReactNode; children: ReactNode }>) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-sm font-medium text-muted-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
