'use client';

import React from 'react';
import { ArrowLeft, Plus, Presentation } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { PageCard } from './PageCard';
import type { PageSummary } from './pageContents';
import './pages.css';

/** The whole dashboard as a storyboard: every page at a glance; open one to work on or read it. */
export function DashboardPagesOverview({
  title,
  summaries,
  activePageId,
  defaultPageId,
  readOnly,
  onOpen,
  onBack,
  onPresent,
  onCreate,
}: {
  title?: string;
  summaries: PageSummary[];
  activePageId: string | null;
  defaultPageId: string | null;
  readOnly: boolean;
  onOpen: (pageId: string) => void;
  onBack: () => void;
  onPresent: (pageId: string) => void;
  onCreate?: () => void;
}) {
  const t = useTranslations('dashboards');
  const startId = defaultPageId ?? summaries[0]?.page.id ?? null;
  return (
    <AicserUi>
      <section className="dashboard-pages-overview" aria-label={t('pages_overview')}>
        <header className="dashboard-pages-overview__head">
          <div className="dashboard-pages-overview__title">
            <Button variant="ghost" size="icon" onClick={onBack} aria-label={t('pages_back')}>
              <ArrowLeft />
            </Button>
            <h2>{title || t('pages_overview')}</h2>
            <span className="dashboard-pages-overview__count">{t('pages_count', { count: summaries.length })}</span>
          </div>
          {startId ? (
            <Button onClick={() => onPresent(startId)}>
              <Presentation />
              {t('pages_present')}
            </Button>
          ) : null}
        </header>
        <ol className="dashboard-pages-overview__grid">
          {summaries.map((s, i) => (
            <li key={s.page.id}>
              <PageCard summary={s} index={i} active={s.page.id === activePageId} start={s.page.id === startId} onOpen={() => onOpen(s.page.id)} />
            </li>
          ))}
          {!readOnly && onCreate ? (
            <li>
              <button type="button" className="dashboard-pages-overview__card dashboard-pages-overview__card--add" onClick={onCreate}>
                <Plus className="size-4" aria-hidden />
                <span>{t('pages_add')}</span>
              </button>
            </li>
          ) : null}
        </ol>
      </section>
    </AicserUi>
  );
}
