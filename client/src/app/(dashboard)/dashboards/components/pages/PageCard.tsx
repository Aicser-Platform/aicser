'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { PageThumbnail } from './PageThumbnail';
import type { PageSummary } from './pageContents';
import './pages.css';

/** One page as a card: its layout drawn small, its number and name, and what it shows. */
export function PageCard({
  summary,
  index,
  active,
  start,
  onOpen,
}: {
  summary: PageSummary;
  index: number;
  active?: boolean;
  start?: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations('dashboards');
  const s = summary;
  return (
    <button type="button" className={`dashboard-pages-overview__card${active ? ' is-active' : ''}`} onClick={onOpen}>
      <span className="dashboard-pages-overview__thumb">
        <PageThumbnail summary={s} height={150} />
      </span>
      <span className="dashboard-pages-overview__body">
        <span className="dashboard-pages-overview__name">
          <span className="dashboard-pages-overview__num">{index + 1}</span>
          <span className="dashboard-pages-overview__label">{s.page.name}</span>
          {start ? (
            <AicserUiInline>
              <Badge>{t('pages_start')}</Badge>
            </AicserUiInline>
          ) : null}
        </span>
        <span className="dashboard-pages-overview__story">
          {s.titles.length ? s.titles.slice(0, 3).join(' · ') : t('pages_empty')}
          {s.titles.length > 3 ? ` · ${t('pages_more', { count: s.titles.length - 3 })}` : ''}
        </span>
      </span>
    </button>
  );
}
