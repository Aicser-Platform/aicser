'use client';

import React, { useState } from 'react';
import { Button, Dropdown, Input, Select, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import { AppstoreOutlined, DeleteOutlined, EditOutlined, MoreOutlined, PlusOutlined, StarFilled, StarOutlined } from '@ant-design/icons';
import { useTranslations } from 'next-intl';
import { PageThumbnail } from './PageThumbnail';
import type { PageSummary } from './pageContents';
import type { DashboardNavigation, HomeSetting, NavigationStyle } from '../../utils/dashboardNavigation';
import './pages.css';
import { dialog } from '@/lib/ui/dialog';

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
  const ids = summaries.map((s) => s.page.id);

  const commitRename = async () => {
    if (!renaming) return;
    const name = renaming.name.trim();
    const page = summaries.find((s) => s.page.id === renaming.id)?.page;
    setRenaming(null);
    if (name && page && name !== page.name) await handlers.onRename?.(renaming.id, name);
  };
  const menu = (id: string): MenuProps['items'] => [
    ...(handlers.onRename ? [{ key: 'rename', icon: <EditOutlined />, label: t('pages_rename') }] : []),
    ...(handlers.onSetDefault && id !== defaultPageId ? [{ key: 'default', icon: <StarOutlined />, label: t('pages_make_start') }] : []),
    ...(handlers.onDelete && summaries.length > 1 ? [{ type: 'divider' as const }, { key: 'delete', icon: <DeleteOutlined />, danger: true, label: t('pages_delete') }] : []),
  ];
  const onMenu = (id: string, key: string) => {
    const page = summaries.find((s) => s.page.id === id)?.page;
    if (key === 'rename' && page) setRenaming({ id, name: page.name });
    if (key === 'default') void handlers.onSetDefault?.(id);
    if (key === 'delete' && handlers.onDelete) confirmDeletePage(t, summaries, id, handlers.onDelete);
  };

  return (
    <div className="dashboard-pages-panel">
      <div className="dashboard-pages-panel__bar">
        <Tooltip title={t('pages_overview_hint')}>
          <Button size="small" icon={<AppstoreOutlined />} onClick={onOverview}>
            {t('pages_overview')}
          </Button>
        </Tooltip>
        {!readOnly && handlers.onCreate ? (
          <Tooltip title={t('pages_add')}>
            <Button
              size="small"
              type="text"
              icon={<PlusOutlined />}
              aria-label={t('pages_add')}
              onClick={() => void handlers.onCreate?.(t('pages_new_name', { n: summaries.length + 1 }))}
            />
          </Tooltip>
        ) : null}
      </div>
      <ol className="dashboard-pages-panel__list" aria-label={t('pages_title')}>
        {summaries.map((s, i) => {
          const active = s.page.id === activePageId;
          const items = readOnly ? [] : menu(s.page.id);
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
              <Dropdown trigger={['contextMenu']} disabled={!items?.length} menu={{ items, onClick: ({ key }) => onMenu(s.page.id, key) }}>
                <button
                  type="button"
                  className="dashboard-pages-panel__open"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handlers.onSelect(s.page.id)}
                  onDoubleClick={() => !readOnly && handlers.onRename && setRenaming({ id: s.page.id, name: s.page.name })}
                >
                  <span className="dashboard-pages-panel__num">{i + 1}</span>
                  <span className="dashboard-pages-panel__thumb">
                    <PageThumbnail summary={s} height={64} />
                  </span>
                </button>
              </Dropdown>
              <div className="dashboard-pages-panel__meta">
                {renaming?.id === s.page.id ? (
                  <Input
                    size="small"
                    autoFocus
                    value={renaming.name}
                    maxLength={80}
                    aria-label={t('pages_rename')}
                    onChange={(e) => setRenaming({ id: s.page.id, name: e.target.value })}
                    onBlur={() => void commitRename()}
                    onPressEnter={() => void commitRename()}
                    onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                  />
                ) : (
                  <span className="dashboard-pages-panel__name" title={s.page.name}>
                    {s.page.id === defaultPageId ? <StarFilled className="dashboard-pages-panel__start" aria-label={t('pages_start')} /> : null}
                    {s.page.name}
                  </span>
                )}
                {items?.length && renaming?.id !== s.page.id ? (
                  <Dropdown trigger={['click']} menu={{ items, onClick: ({ key }) => onMenu(s.page.id, key) }}>
                    <Button size="small" type="text" icon={<MoreOutlined />} aria-label={t('pages_actions', { name: s.page.name })} />
                  </Dropdown>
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
            <Select<NavigationStyle>
              size="small"
              value={navigation?.style ?? 'auto'}
              onChange={(style) => onNavigationChange({ ...navigation, style })}
              options={(['auto', 'tabs', 'side', 'none'] as NavigationStyle[]).map((v) => ({ value: v, label: t(`nav_style_${v}`) }))}
              popupMatchSelectWidth={false}
            />
          </label>
          <label className="dashboard-pages-panel__setting">
            <span>{t('nav_home')}</span>
            <Select<HomeSetting>
              size="small"
              value={navigation?.home ?? 'auto'}
              onChange={(home) => onNavigationChange({ ...navigation, home })}
              options={(['auto', 'on', 'off'] as HomeSetting[]).map((v) => ({ value: v, label: t(`nav_home_${v}`) }))}
              popupMatchSelectWidth={false}
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}
