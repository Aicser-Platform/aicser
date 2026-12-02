'use client';

import React, { useState } from 'react';
import {
  BarChart3,
  File,
  FileText,
  Home,
  LayoutDashboard,
  LayoutGrid,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  Table2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { PageIcon, PageSummary } from './pageContents';
import { HOME_PAGE_ID } from '../../utils/dashboardNavigation';
import './pages.css';

const ICONS: Record<PageIcon, React.ReactNode> = {
  kpi: <LayoutDashboard className="size-4" />,
  chart: <BarChart3 className="size-4" />,
  table: <Table2 className="size-4" />,
  map: <MapPin className="size-4" />,
  text: <FileText className="size-4" />,
  empty: <File className="size-4" />,
};

const COLLAPSE_KEY = 'aicser:dashboard-nav:collapsed';

/** App-style navigation down the side: Home, then every page with an icon for what it holds. */
export function DashboardAppNav({
  summaries,
  activeId,
  showHome,
  onSelect,
}: {
  summaries: PageSummary[];
  /** A page id, or HOME_PAGE_ID. */
  activeId: string | null;
  showHome: boolean;
  onSelect: (id: string) => void;
}) {
  const t = useTranslations('dashboards');
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      } catch {
        /* per-browser convenience only */
      }
      return !c;
    });
  };
  const item = (id: string, icon: React.ReactNode, label: string) => {
    const active = id === activeId;
    const button = (
      <button
        type="button"
        className={`dashboard-app-nav__item${active ? ' is-active' : ''}`}
        aria-current={active ? 'page' : undefined}
        onClick={() => onSelect(id)}
      >
        <span className="dashboard-app-nav__icon" aria-hidden="true">{icon}</span>
        {collapsed ? <span className="sr-only">{label}</span> : <span className="dashboard-app-nav__label">{label}</span>}
      </button>
    );
    return (
      <li key={id}>
        {collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        ) : (
          button
        )}
      </li>
    );
  };
  return (
    <AicserUi>
      <nav className={`dashboard-app-nav no-print${collapsed ? ' is-collapsed' : ''}`} aria-label={t('nav_pages')}>
        <ul>
          {showHome ? item(HOME_PAGE_ID, <Home className="size-4" />, t('nav_home')) : null}
          {summaries.map((s) => item(s.page.id, ICONS[s.icon], s.page.name))}
        </ul>
        <button
          type="button"
          className="dashboard-app-nav__collapse"
          onClick={toggle}
          aria-label={collapsed ? t('nav_expand') : t('nav_collapse')}
          aria-expanded={!collapsed}
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
      </nav>
    </AicserUi>
  );
}

/** Phones and narrow embeds: the same places as a row of chips. */
export function DashboardNavChips({
  summaries,
  activeId,
  showHome,
  onSelect,
}: {
  summaries: PageSummary[];
  activeId: string | null;
  showHome: boolean;
  onSelect: (id: string) => void;
}) {
  const t = useTranslations('dashboards');
  const items = [...(showHome ? [{ id: HOME_PAGE_ID, name: t('nav_home') }] : []), ...summaries.map((s) => ({ id: s.page.id, name: s.page.name }))];
  return (
    <div className="dashboard-nav-chips no-print" role="tablist" aria-label={t('nav_pages')}>
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          role="tab"
          aria-selected={i.id === activeId}
          className={`dashboard-nav-chips__chip${i.id === activeId ? ' is-active' : ''}`}
          onClick={() => onSelect(i.id)}
        >
          {i.id === HOME_PAGE_ID ? <LayoutGrid className="size-3.5" aria-hidden /> : null}
          {i.name}
        </button>
      ))}
    </div>
  );
}
