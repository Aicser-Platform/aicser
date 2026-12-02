'use client';

import React, { useState } from 'react';
import { LayoutGrid, MoreHorizontal, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { dialog } from '@/lib/ui/dialog';
import { PageThumbnail } from './PageThumbnail';
import type { PageSummary } from './pageContents';
import type { DashboardNavigation, HomeSetting, NavigationStyle } from '../../utils/dashboardNavigation';
import './pages.css';

export type PageHandlers = {
  onSelect: (pageId: string) => void;
  onCreate?: (name: string) => Promise<void>;
  onRename?: (pageId: string, name: string) => Promise<void>;
  onDelete?: (pageId: string, moveWidgetsToPageId?: string) => Promise<void>;
  onReorder?: (pageIds: string[]) => Promise<void>;
  onSetDefault?: (pageId: string) => Promise<void>;
};

/** Page order after dragging `from` onto `to` (it takes `to`'s place). */
export function moveTo(ids: string[], from: string, to: string): string[] {
  if (from === to) return ids;
  const rest = ids.filter((id) => id !== from);
  const at = rest.indexOf(to);
  const fromIdx = ids.indexOf(from);
  const toIdx = ids.indexOf(to);
  rest.splice(fromIdx < toIdx ? at + 1 : at, 0, from);
  return rest;
}

/** Delete a page, keeping its widgets: they move to the page next to it. */
export function confirmDeletePage(
  t: ReturnType<typeof useTranslations>,
  summaries: PageSummary[],
  pageId: string,
  onDelete: NonNullable<PageHandlers['onDelete']>
) {
  const idx = summaries.findIndex((s) => s.page.id === pageId);
  const neighbour = summaries[idx + 1] ?? summaries[idx - 1];
  const s = summaries[idx];
  if (!s || !neighbour) return;
  dialog.confirm({
    title: t('pages_delete_title', { name: s.page.name }),
    content: s.blocks.length ? t('pages_delete_keeps', { count: s.blocks.length, page: neighbour.page.name }) : undefined,
    okText: t('pages_delete'),
    okButtonProps: { danger: true },
    onOk: () => onDelete(pageId, s.blocks.length ? neighbour.page.id : undefined),
  });
}

/** Every page down the side, drawn as its layout: click to open, drag to reorder, double-click to rename. */
export function DashboardPagesPanel({
  summaries,
  activePageId,
  defaultPageId,
  readOnly,
  handlers,
  onOverview,
  navigation,
  onNavigationChange,
}: {
  summaries: PageSummary[];
  activePageId: string | null;
  defaultPageId: string | null;
  readOnly: boolean;
  handlers: PageHandlers;
  onOverview: () => void;
  /** How readers move between pages; editable when onNavigationChange is given. */
  navigation?: DashboardNavigation;
  onNavigationChange?: (next: DashboardNavigation) => void;
}) {
  const t = useTranslations('dashboards');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const ids = summaries.map((s) => s.page.id);

  const commitRename = async () => {
    if (!renaming) return;
    const name = renaming.name.trim();
    const page = summaries.find((s) => s.page.id === renaming.id)?.page;
    setRenaming(null);
    if (name && page && name !== page.name) await handlers.onRename?.(renaming.id, name);
  };

  const onMenu = (id: string, key: string) => {
    const page = summaries.find((s) => s.page.id === id)?.page;
    if (key === 'rename' && page) setRenaming({ id, name: page.name });
    if (key === 'default') void handlers.onSetDefault?.(id);
    if (key === 'delete' && handlers.onDelete) confirmDeletePage(t, summaries, id, handlers.onDelete);
  };

  return (
    <AicserUi>
      <div className="dashboard-pages-panel">
        <div className="dashboard-pages-panel__bar">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" onClick={onOverview}>
                <LayoutGrid />
                {t('pages_overview')}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('pages_overview_hint')}</TooltipContent>
          </Tooltip>
          {!readOnly && handlers.onCreate ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('pages_add')}
                  onClick={() => void handlers.onCreate?.(t('pages_new_name', { n: summaries.length + 1 }))}
                >
                  <Plus />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('pages_add')}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <ol className="dashboard-pages-panel__list" aria-label={t('pages_title')}>
          {summaries.map((s, i) => {
            const active = s.page.id === activePageId;
            const canRename = !readOnly && !!handlers.onRename;
            const canDefault = !readOnly && !!handlers.onSetDefault && s.page.id !== defaultPageId;
            const canDelete = !readOnly && !!handlers.onDelete && summaries.length > 1;
            const hasMenu = canRename || canDefault || canDelete;
            return (
              <li
                key={s.page.id}
                className={[
                  'dashboard-pages-panel__item',
                  active && 'is-active',
                  over === s.page.id && dragging && dragging !== s.page.id && 'is-over',
                ]
                  .filter(Boolean)
                  .join(' ')}
                draggable={!readOnly && !!handlers.onReorder && !renaming}
                onDragStart={(e) => {
                  setDragging(s.page.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', s.page.id);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  setOver(s.page.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragging && dragging !== s.page.id) void handlers.onReorder?.(moveTo(ids, dragging, s.page.id));
                  setDragging(null);
                  setOver(null);
                }}
              >
                <button
                  type="button"
                  className="dashboard-pages-panel__open"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handlers.onSelect(s.page.id)}
                  onDoubleClick={() => canRename && setRenaming({ id: s.page.id, name: s.page.name })}
                  onContextMenu={(e) => {
                    if (!hasMenu) return;
                    e.preventDefault();
                    setMenuId(s.page.id);
                  }}
                >
                  <span className="dashboard-pages-panel__num">{i + 1}</span>
                  <span className="dashboard-pages-panel__thumb">
                    <PageThumbnail summary={s} height={64} />
                  </span>
                </button>
                <div className="dashboard-pages-panel__meta">
                  {renaming?.id === s.page.id ? (
                    <Input
                      className="h-7"
                      autoFocus
                      value={renaming.name}
                      maxLength={80}
                      aria-label={t('pages_rename')}
                      onChange={(e) => setRenaming({ id: s.page.id, name: e.target.value })}
                      onBlur={() => void commitRename()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitRename();
                        if (e.key === 'Escape') setRenaming(null);
                      }}
                    />
                  ) : (
                    <span className="dashboard-pages-panel__name" title={s.page.name}>
                      {s.page.id === defaultPageId ? <Star className="dashboard-pages-panel__start size-3 fill-current" aria-label={t('pages_start')} /> : null}
                      {s.page.name}
                    </span>
                  )}
                  {hasMenu && renaming?.id !== s.page.id ? (
                    <DropdownMenu open={menuId === s.page.id} onOpenChange={(next) => setMenuId(next ? s.page.id : null)}>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-sm" variant="ghost" aria-label={t('pages_actions', { name: s.page.name })}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {canRename ? (
                          <DropdownMenuItem onSelect={() => onMenu(s.page.id, 'rename')}>
                            <Pencil /> {t('pages_rename')}
                          </DropdownMenuItem>
                        ) : null}
                        {canDefault ? (
                          <DropdownMenuItem onSelect={() => onMenu(s.page.id, 'default')}>
                            <Star /> {t('pages_make_start')}
                          </DropdownMenuItem>
                        ) : null}
                        {canDelete ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => onMenu(s.page.id, 'delete')}>
                              <Trash2 /> {t('pages_delete')}
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
        {!readOnly && onNavigationChange ? (
          <div className="dashboard-pages-panel__settings">
            <span className="dashboard-pages-panel__settings-title">{t('nav_settings')}</span>
            <label className="dashboard-pages-panel__setting">
              <span>{t('nav_style')}</span>
              <NativeSelect
                size="sm"
                aria-label={t('nav_style')}
                value={navigation?.style ?? 'auto'}
                onChange={(e) => onNavigationChange({ ...navigation, style: e.target.value as NavigationStyle })}
              >
                {(['auto', 'tabs', 'side', 'none'] as NavigationStyle[]).map((v) => (
                  <NativeSelectOption key={v} value={v}>{t(`nav_style_${v}`)}</NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <label className="dashboard-pages-panel__setting">
              <span>{t('nav_home')}</span>
              <NativeSelect
                size="sm"
                aria-label={t('nav_home')}
                value={navigation?.home ?? 'auto'}
                onChange={(e) => onNavigationChange({ ...navigation, home: e.target.value as HomeSetting })}
              >
                {(['auto', 'on', 'off'] as HomeSetting[]).map((v) => (
                  <NativeSelectOption key={v} value={v}>{t(`nav_home_${v}`)}</NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          </div>
        ) : null}
      </div>
    </AicserUi>
  );
}
