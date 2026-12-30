'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ArrowLeft, ArrowRight, MoreHorizontal, Plus, Star, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { notify as message } from '@/lib/ui/notify';

export type DashboardPageItem = {
  id: string;
  name: string;
  page_order?: number;
  filters?: import('@/types/dashboard').DashboardFilter[];
};

type Props = {
  pages: DashboardPageItem[];
  activePageId: string | null;
  defaultPageId?: string | null;
  onSelect: (pageId: string) => void;
  /** Unused in readOnly mode — the add/rename/delete affordances aren't rendered then. */
  onCreate?: (name: string) => Promise<void>;
  onRename?: (pageId: string, name: string) => Promise<void>;
  onDelete?: (pageId: string, moveWidgetsToPageId?: string) => Promise<void>;
  onReorder?: (pageIds: string[]) => Promise<void>;
  onSetDefault?: (pageId: string) => Promise<void>;
  readOnly?: boolean;
  showEmptyPlaceholder?: boolean;
  embedded?: boolean;
};

export function DashboardPageTabs({
  pages,
  activePageId,
  defaultPageId,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onReorder,
  onSetDefault,
  readOnly = false,
  showEmptyPlaceholder = false,
  embedded = false,
}: Props) {
  const t = useTranslations('dashboards');
  const tCommon = useTranslations('common');
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineEditValue, setInlineEditValue] = useState('');
  const [deletingPage, setDeletingPage] = useState<DashboardPageItem | null>(null);
  const [moveWidgetsTo, setMoveWidgetsTo] = useState<string | undefined>();
  const addInputRef = useRef<HTMLInputElement>(null);

  const displayPages =
    pages.length > 0
      ? pages
      : showEmptyPlaceholder
        ? [{ id: '__placeholder__', name: t('new_page_default') }]
        : [];

  useEffect(() => {
    if (adding) addInputRef.current?.focus();
  }, [adding]);

  const commitInlineRename = async (pageId: string) => {
    const name = inlineEditValue.trim();
    setInlineEditId(null);
    if (!name) return;
    const page = pages.find((p) => p.id === pageId);
    if (page && page.name !== name) {
      await onRename?.(pageId, name);
      message.success(t('page_renamed'));
    }
  };

  const handleQuickAdd = async () => {
    const name = newName.trim() || t('new_page_default');
    await onCreate?.(name);
    setNewName('');
    setAdding(false);
    message.success(t('page_created'));
  };

  const handleDelete = async () => {
    if (!deletingPage) return;
    if (pages.length <= 1) {
      message.warning(t('cannot_delete_last_page'));
      setDeletingPage(null);
      return;
    }
    await onDelete?.(deletingPage.id, moveWidgetsTo);
    setDeletingPage(null);
  };

  if (!readOnly && !showEmptyPlaceholder && pages.length === 0) return null;

  const activeKey = activePageId || displayPages[0]?.id;

  return (
    <AicserUi>
    <div className={embedded ? 'flex items-center flex-1 min-w-0' : 'flex items-center mb-2.5 py-1 border-b border-border-light'}>
      <div className="flex items-center gap-1 flex-wrap min-w-0">
        {displayPages.map((page) => {
          const isActive = page.id === activeKey;
          const isPlaceholder = page.id === '__placeholder__';
          const isEditing = inlineEditId === page.id;
          const idx = pages.findIndex((p) => p.id === page.id);

          return (
            <div
              key={page.id}
              className={`group inline-flex h-8 items-center gap-1 max-w-[200px] px-3 rounded-lg border transition-colors ${
                isActive ? 'bg-card border-border' : 'border-transparent hover:bg-accent'
              } ${isPlaceholder ? 'opacity-65' : ''}`}
            >
              {defaultPageId === page.id && !isPlaceholder && pages.length > 1 ? (
                <Star className="size-2.5 shrink-0 fill-current text-amber-500" aria-hidden />
              ) : null}

              {isEditing ? (
                <Input
                  className="h-7 w-[100px] min-w-[80px]"
                  value={inlineEditValue}
                  autoFocus
                  aria-label={t('page_rename_hint')}
                  onChange={(e) => setInlineEditValue(e.target.value)}
                  onBlur={() => void commitInlineRename(page.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commitInlineRename(page.id);
                    if (e.key === 'Escape') setInlineEditId(null);
                  }}
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <button
                  type="button"
                  className={`border-none bg-transparent p-0 m-0 text-[13px] cursor-pointer truncate max-w-[120px] ${
                    isActive ? 'text-text font-semibold' : 'text-text-secondary font-medium'
                  }`}
                  onClick={() => {
                    if (!isPlaceholder) onSelect(page.id);
                  }}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    if (readOnly || isPlaceholder) return;
                    setInlineEditId(page.id);
                    setInlineEditValue(page.name);
                  }}
                  title={readOnly ? page.name : t('page_rename_hint')}
                >
                  {page.name}
                </button>
              )}

              {!readOnly && !isPlaceholder && !isEditing ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="opacity-45 group-hover:opacity-100"
                      aria-label={t('page_actions')}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {onSetDefault ? (
                      <DropdownMenuItem disabled={defaultPageId === page.id} onSelect={() => void onSetDefault(page.id)}>
                        <Star className={defaultPageId === page.id ? 'fill-current' : undefined} />
                        {defaultPageId === page.id ? t('default_page') : t('set_default_page')}
                      </DropdownMenuItem>
                    ) : null}
                    {onReorder && idx > 0 ? (
                      <DropdownMenuItem onSelect={() => {
                        const ids = pages.map((p) => p.id);
                        [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
                        void onReorder(ids);
                      }}>
                        <ArrowLeft /> {t('move_page_left')}
                      </DropdownMenuItem>
                    ) : null}
                    {onReorder && idx >= 0 && idx < pages.length - 1 ? (
                      <DropdownMenuItem onSelect={() => {
                        const ids = pages.map((p) => p.id);
                        [ids[idx], ids[idx + 1]] = [ids[idx + 1], ids[idx]];
                        void onReorder(ids);
                      }}>
                        <ArrowRight /> {t('move_page_right')}
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={pages.length <= 1}
                      onSelect={() => {
                        setDeletingPage(page);
                        const other = pages.find((p) => p.id !== page.id);
                        setMoveWidgetsTo(other?.id);
                      }}
                    >
                      <Trash2 /> {t('delete_page_title')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          );
        })}

        {!readOnly && (
          <>
            {adding ? (
              <Input
                ref={addInputRef}
                className="h-7 w-[120px]"
                placeholder={t('page_name_placeholder')}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onBlur={() => {
                  if (newName.trim()) void handleQuickAdd();
                  else setAdding(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleQuickAdd();
                  if (e.key === 'Escape') {
                    setAdding(false);
                    setNewName('');
                  }
                }}
              />
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0 text-muted-foreground"
                onClick={() => setAdding(true)}
              >
                <Plus />
                {t('add_page')}
              </Button>
            )}
          </>
        )}
      </div>

      <Dialog open={!!deletingPage} onOpenChange={(open) => { if (!open) setDeletingPage(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('delete_page_title')}</DialogTitle>
          </DialogHeader>
          <p className="m-0">{t('delete_page_confirm', { name: deletingPage?.name || '' })}</p>
          {pages.length > 2 && (
            <div className="mt-3">
              <div className="mb-1.5 text-xs text-text-tertiary">
                {t('move_widgets_to_page')}
              </div>
              <select
                className="w-full px-2 py-1.5 rounded-md border border-border-light bg-bg-container text-text"
                value={moveWidgetsTo || ''}
                onChange={(e) => setMoveWidgetsTo(e.target.value)}
              >
                {pages
                  .filter((p) => p.id !== deletingPage?.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingPage(null)}>{tCommon('cancel')}</Button>
            <Button variant="destructive" onClick={() => void handleDelete()}>{t('remove')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </AicserUi>
  );
}

export default DashboardPageTabs;
