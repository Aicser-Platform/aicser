'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { PageCard } from './PageCard';
import type { PageSummary } from './pageContents';
import './pages.css';

/** Where a reader starts: every page as a card; open one to read it. */
export function DashboardHome({
  description,
  summaries,
  onOpen,
}: {
  description?: string;
  summaries: PageSummary[];
  onOpen: (pageId: string) => void;
}) {
  const t = useTranslations('dashboards');
  return (
    <section className="dashboard-home" aria-label={t('nav_home')}>
      {description?.trim() ? <p className="dashboard-home__lead">{description.trim()}</p> : null}
      <ol className="dashboard-pages-overview__grid">
        {summaries.map((s, i) => (
          <li key={s.page.id}>
            <PageCard summary={s} index={i} onOpen={() => onOpen(s.page.id)} />
          </li>
        ))}
      </ol>
    </section>
  );
}
