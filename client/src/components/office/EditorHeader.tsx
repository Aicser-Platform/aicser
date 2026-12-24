'use client';

import { ArrowLeft, Cloud, CloudAlert, Copy, Loader2, MoreHorizontal, RefreshCw, Share2, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { type OfficeSaveState } from '@/hooks/useOfficeFile';
import { type FileType } from '@/lib/office/fileTypes';
import { cn } from '@/lib/ui/utils';
import { FileSwitcher } from './FileSwitcher';
import { ShareDialog } from './ShareDialog';
import { useTranslations } from 'next-intl';

/**
 * The top bar of the Docs and Slides editors: back to the list, the title (renamed in place), the save status, Share
 * (owner: people and a view link, approved by an organization owner or admin), the editor's own actions
 * (`children`) and a More menu (copy, delete, plus `menu` items).
 */
export function EditorHeader({
  fileId,
  role,
  fileType,
  noun,
  listLabel,
  title,
  saveState,
  onBack,
  onRename,
  lockTitle = false,
  onReload,
  onCopy,
  onDelete,
  menu,
  presence,
  children,
}: Readonly<{
  /** Who else has it open (live editing). */
  presence?: ReactNode;
  fileId: string;
  /** owner | edit | view (shared with this person). */
  role: 'owner' | 'edit' | 'view';
  fileType: FileType;
  /** "document" / "presentation". */
  noun: string;
  /** "Docs" / "Slides". */
  listLabel: string;
  title: string;
  saveState: OfficeSaveState;
  onBack: () => void;
  onRename: (title: string) => void;
  /** The title stays as it was when this version is sealed. */
  lockTitle?: boolean;
  onReload: () => void;
  onCopy: () => void;
  onDelete: () => void;
  menu?: ReactNode;
  children?: ReactNode;
}>) {
  const te = useTranslations('office_editor');
  const [sharing, setSharing] = useState(false);
  const readOnly = saveState === 'readonly' || role === 'view';
  const owner = role === 'owner';
  const failed = saveState === 'error' || saveState === 'conflict';
  const StatusIcon = saveState === 'saving' ? Loader2 : failed ? CloudAlert : Cloud;
  return (
    <header className="flex flex-wrap items-center gap-2 border-b bg-background px-3 py-1">
      <Button variant="ghost" size="icon-sm" aria-label={te('back_to', { list: listLabel })} onClick={onBack}>
        <ArrowLeft />
      </Button>
      <FileSwitcher fileType={fileType} currentId={fileId} />
      <Input
        aria-label={te('title_of', { noun })}
        value={title}
        readOnly={readOnly || lockTitle}
        className="h-8 max-w-md border-transparent bg-transparent px-1 text-base font-semibold shadow-none hover:border-input focus-visible:border-input dark:bg-transparent"
        onChange={(e) => onRename(e.target.value)}
      />
      <span
        className={cn('flex items-center gap-1 text-xs', failed ? 'text-destructive' : 'text-muted-foreground')}
        role="status"
      >
        <StatusIcon className={cn('size-3.5', saveState === 'saving' && 'animate-spin')} aria-hidden="true" />
        {te(`save_${saveState}`)}
      </span>
      {presence}
      {!owner && (
        <Badge variant="outline" title={te('shared_with_you')}>
          {role === 'edit' ? te('shared_can_edit') : te('shared_view_only')}
        </Badge>
      )}
      {saveState === 'conflict' && (
        <Button size="sm" variant="outline" onClick={onReload}>
          <RefreshCw />{te('reload')}
        </Button>
      )}
      {readOnly && (
        <Button size="sm" variant="outline" onClick={onCopy}>
          <Copy />{te('make_a_copy_to_edit')}
        </Button>
      )}
      <div className="ml-auto flex min-w-0 max-w-full items-center gap-2">
        {/* On a phone the actions scroll sideways; the More menu stays in reach. */}
        <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
          {children}
          {owner && (
            <Button size="icon-sm" variant="outline" aria-label={te('share')} title={te('share')} onClick={() => setSharing(true)}>
              <Share2 />
            </Button>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={te('more_actions', { noun })}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {menu}
            <DropdownMenuItem onSelect={onCopy}>
              <Copy />{te('make_a_copy')}
            </DropdownMenuItem>
            {owner && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                  <Trash2 /> {te('delete_noun', { noun })}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {owner && <ShareDialog fileId={fileId} title={title} noun={noun} open={sharing} onOpenChange={setSharing} />}
    </header>
  );
}
