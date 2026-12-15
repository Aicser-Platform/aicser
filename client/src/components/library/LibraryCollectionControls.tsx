'use client';

/**
 * Shared library collection CRUD — Chart Designer + Dashboard Studio.
 *
 * Delete impact (industry default): removes the folder only; items become unfiled.
 * Charts/dashboards themselves are never deleted by this control.
 */

import React, { useMemo, useState } from 'react';
import { Folder, FolderPlus, MoreHorizontal, Pencil, Settings, Trash2 } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { formatApiValidationError } from '@/utils/validationErrorMessage';
import { dialog } from '@/lib/ui/dialog';
import { notify as message } from '@/lib/ui/notify';
import { UiText } from '@/lib/i18n/uiText';

export type LibraryCollectionOption = {
  id: string;
  name: string;
};

type Labels = {
  allCollections: string;
  newCollection: string;
  renameCollection: string;
  deleteCollection: string;
  deleteConfirmTitle: string;
  deleteConfirmBody: string;
  create: string;
  save: string;
  namePlaceholder: string;
  created: string;
  renamed: string;
  deleted: string;
  manageCollection: string;
  manageCollections?: string;
  noCollections?: string;
  filterByCollection?: string;
};

type Props = {
  collections: LibraryCollectionOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  onCollectionsChange: (next: LibraryCollectionOption[]) => void;
  createCollection: (name: string) => Promise<LibraryCollectionOption>;
  renameCollection: (id: string, name: string) => Promise<LibraryCollectionOption>;
  deleteCollection: (id: string) => Promise<void>;
  labels: Labels;
  /** Extra trailing controls (e.g. Chart Designer "Add chart") */
  extra?: React.ReactNode;
  className?: string;
};

function NameDialog({
  open,
  title,
  okText,
  draftName,
  placeholder,
  busy,
  onDraft,
  onCancel,
  onOk,
}: {
  open: boolean;
  title: string;
  okText: string;
  draftName: string;
  placeholder: string;
  busy: boolean;
  onDraft: (value: string) => void;
  onCancel: () => void;
  onOk: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <Input
          autoFocus
          value={draftName}
          onChange={(e) => onDraft(e.target.value)}
          placeholder={placeholder}
          maxLength={80}
          onKeyDown={(e) => { if (e.key === 'Enter') onOk(); }}
        />
        <p className="m-0 text-right text-xs text-muted-foreground">{draftName.length}/80</p>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}><UiText s="Cancel" /></Button>
          <Button disabled={busy} onClick={onOk}>
            {busy ? <Spinner /> : null}
            {okText}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LibraryCollectionControls({
  collections,
  value,
  onChange,
  onCollectionsChange,
  createCollection,
  renameCollection,
  deleteCollection,
  labels,
  extra,
  className,
}: Props) {
  const [createOpen, setCreateOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [renameTarget, setRenameTarget] = useState<LibraryCollectionOption | null>(null);
  const [busy, setBusy] = useState(false);

  const selected = useMemo(
    () => collections.find((c) => c.id === value) || null,
    [collections, value],
  );

  const manageTitle = labels.manageCollections || labels.manageCollection;

  const openCreate = () => {
    setDraftName('');
    setCreateOpen(true);
  };

  const openRename = (target?: LibraryCollectionOption | null) => {
    const row = target ?? selected;
    if (!row) return;
    setRenameTarget(row);
    setDraftName(row.name);
    setRenameOpen(true);
  };

  const handleCreate = async () => {
    const name = draftName.trim();
    if (!name) return;
    setBusy(true);
    try {
      const created = await createCollection(name);
      onCollectionsChange([...collections, created]);
      onChange(created.id);
      setCreateOpen(false);
      setDraftName('');
      message.success(labels.created);
    } catch (err) {
      message.error(formatApiValidationError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async () => {
    if (!renameTarget) return;
    const name = draftName.trim();
    if (!name) return;
    setBusy(true);
    try {
      const updated = await renameCollection(renameTarget.id, name);
      onCollectionsChange(
        collections.map((c) => (c.id === updated.id ? { ...c, name: updated.name } : c)),
      );
      setRenameOpen(false);
      setRenameTarget(null);
      message.success(labels.renamed);
    } catch (err) {
      message.error(formatApiValidationError(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = (target: LibraryCollectionOption) => {
    dialog.confirm({
      title: labels.deleteConfirmTitle.replace('{name}', target.name),
      content: labels.deleteConfirmBody,
      okText: labels.deleteCollection,
      okType: 'danger',
      onOk: async () => {
        try {
          await deleteCollection(target.id);
          onCollectionsChange(collections.filter((c) => c.id !== target.id));
          if (value === target.id) onChange(null);
          message.success(labels.deleted);
        } catch (err) {
          message.error(formatApiValidationError(err));
          throw err;
        }
      },
    });
  };

  return (
    <>
      <AicserUi>
      <div className={`library-collection-controls ${className || ''}`.trim()}>
        <NativeSelect
          size="sm"
          className="library-collection-select"
          aria-label={labels.filterByCollection || labels.allCollections}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <NativeSelectOption value="">{labels.filterByCollection || labels.allCollections}</NativeSelectOption>
          {collections.map((c) => (
            <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>
          ))}
        </NativeSelect>
        <div className="library-collection-actions">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="icon-sm" variant="outline" aria-label={labels.newCollection} onClick={openCreate}>
                <FolderPlus />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{labels.newCollection}</TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="outline" aria-label={manageTitle} disabled={collections.length === 0}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{manageTitle}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent>
              <DropdownMenuItem disabled={collections.length === 0} onSelect={() => setManageOpen(true)}>
                <Settings />
                {manageTitle}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!selected} onSelect={() => openRename(selected)}>
                <Pencil />
                {labels.renameCollection}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" disabled={!selected} onSelect={() => selected && confirmDelete(selected)}>
                <Trash2 />
                {labels.deleteCollection}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {extra ? <div className="library-collection-extra">{extra}</div> : null}
        </div>
      </div>
      </AicserUi>

      <NameDialog
        open={createOpen}
        title={labels.newCollection}
        okText={labels.create}
        draftName={draftName}
        placeholder={labels.namePlaceholder}
        busy={busy}
        onDraft={setDraftName}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreate()}
      />
      <NameDialog
        open={renameOpen}
        title={labels.renameCollection}
        okText={labels.save}
        draftName={draftName}
        placeholder={labels.namePlaceholder}
        busy={busy}
        onDraft={setDraftName}
        onCancel={() => { setRenameOpen(false); setRenameTarget(null); }}
        onOk={() => void handleRename()}
      />

      <Dialog open={manageOpen} onOpenChange={(next) => { if (!next) setManageOpen(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{manageTitle}</DialogTitle>
          </DialogHeader>
          {collections.length === 0 ? (
            <p className="m-0 text-sm text-muted-foreground">{labels.noCollections || labels.allCollections}</p>
          ) : (
            <div className="flex flex-col">
              {collections.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 border-b py-2">
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 bg-transparent text-sm"
                    title={labels.filterByCollection || labels.allCollections}
                    onClick={() => { onChange(item.id); setManageOpen(false); }}
                  >
                    <Folder className="size-4" />
                    {item.name}
                  </button>
                  <div className="flex items-center gap-1">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={labels.renameCollection} onClick={() => openRename(item)}>
                          <Pencil />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{labels.renameCollection}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={labels.deleteCollection} onClick={() => confirmDelete(item)}>
                          <Trash2 />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{labels.deleteCollection}</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="m-0 text-xs text-muted-foreground">{labels.deleteConfirmBody}</p>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default LibraryCollectionControls;
