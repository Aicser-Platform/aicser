'use client';

import { ChevronRight, Folder as FolderIcon, HardDrive } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { cn } from '@/lib/ui/utils';
import { folderAndDescendants, type Folder } from '@/services/folderService';

/** Name a new folder, or rename one. */
export function NameDialog({
  open,
  title,
  initial,
  submitLabel,
  onClose,
  onSubmit,
}: Readonly<{ open: boolean; title: string; initial: string; submitLabel: string; onClose: () => void; onSubmit: (name: string) => void }>) {
  const t = useTranslations('drive');
  const [name, setName] = useState(initial);
  useEffect(() => setName(initial), [initial, open]);
  const submit = () => {
    if (!name.trim()) return;
    onSubmit(name.trim());
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <Input
          autoFocus
          aria-label={t('folder_name')}
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('cancel')}</Button>
          <Button onClick={submit} disabled={!name.trim()}>{submitLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pick a folder: the tree, with "My files" for the top. Folders that can't hold the item are left out. */
export function MoveDialog({
  open,
  name,
  folders,
  current,
  exclude,
  onClose,
  onMove,
}: Readonly<{
  open: boolean;
  name: string;
  folders: Folder[];
  current: string | null;
  /** A folder being moved: it and its subfolders can't be the target. */
  exclude?: string | null;
  onClose: () => void;
  onMove: (folderId: string | null) => void;
}>) {
  const t = useTranslations('drive');
  const [picked, setPicked] = useState<string | null>(current);
  useEffect(() => setPicked(current), [current, open]);
  const banned = exclude ? folderAndDescendants(folders, exclude) : new Set<string>();
  const known = new Set(folders.map((f) => f.id));
  const childrenOf = (parent: string | null) =>
    folders
      .filter((f) => (parent ? f.parent_id === parent : !f.parent_id || !known.has(f.parent_id)) && !banned.has(f.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  const row = (f: Folder, depth: number): ReactNode => (
    <li key={f.id}>
      <button
        type="button"
        role="radio"
        aria-checked={picked === f.id}
        className={cn(
          'flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent py-1.5 pr-2 text-left text-sm hover:bg-muted',
          picked === f.id && 'bg-primary/10 font-medium'
        )}
        style={{ paddingLeft: `${0.5 + depth * 1.1}rem` }}
        onClick={() => setPicked(f.id)}
        onDoubleClick={() => {
          onMove(f.id);
          onClose();
        }}
      >
        {childrenOf(f.id).length ? <ChevronRight className="size-3 text-muted-foreground" aria-hidden="true" /> : <span className="w-3" />}
        <FolderIcon className="size-4 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{f.name}</span>
      </button>
      {childrenOf(f.id).length ? <ul className="m-0 list-none p-0">{childrenOf(f.id).map((c) => row(c, depth + 1))}</ul> : null}
    </li>
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="truncate">{t('move_title', { name })}</DialogTitle>
        </DialogHeader>
        <ul role="radiogroup" aria-label={t('move_to')} className="m-0 max-h-80 list-none overflow-y-auto rounded-md border p-1">
          <li>
            <button
              type="button"
              role="radio"
              aria-checked={picked === null}
              className={cn(
                'flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-sm hover:bg-muted',
                picked === null && 'bg-primary/10 font-medium'
              )}
              onClick={() => setPicked(null)}
            >
              <HardDrive className="size-4 text-muted-foreground" aria-hidden="true" /> {t('my_files')}
            </button>
          </li>
          {childrenOf(null).map((f) => row(f, 1))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('cancel')}</Button>
          <Button
            disabled={picked === current}
            onClick={() => {
              onMove(picked);
              onClose();
            }}
          >
            {t('move_here')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
