'use client';

import React from 'react';
import { Button, Tag } from 'antd';
import { ArrowLeftOutlined, FundProjectionScreenOutlined, PlusOutlined } from '@ant-design/icons';
import { useTranslations } from 'next-intl';
import { PageThumbnail } from './PageThumbnail';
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
    <section className="dashboard-pages-overview" aria-label={t('pages_overview')}>
      <header className="dashboard-pages-overview__head">
        <div className="dashboard-pages-overview__title">
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack} aria-label={t('pages_back')} />
          <h2>{title || t('pages_overview')}</h2>
          <span className="dashboard-pages-overview__count">{t('pages_count', { count: summaries.length })}</span>
        </div>
        {startId ? (
          <Button type="primary" icon={<FundProjectionScreenOutlined />} onClick={() => onPresent(startId)}>
            {t('pages_present')}
          </Button>
        ) : null}
      </header>
      <ol className="dashboard-pages-overview__grid">
        {summaries.map((s, i) => (
          <li key={s.page.id}>
            <button
              type="button"
              className={`dashboard-pages-overview__card${s.page.id === activePageId ? ' is-active' : ''}`}
              onClick={() => onOpen(s.page.id)}
            >
              <span className="dashboard-pages-overview__thumb">
                <PageThumbnail summary={s} height={150} />
              </span>
              <span className="dashboard-pages-overview__body">
                <span className="dashboard-pages-overview__name">
                  <span className="dashboard-pages-overview__num">{i + 1}</span>
                  <span className="dashboard-pages-overview__label">{s.page.name}</span>
                  {s.page.id === startId ? <Tag bordered={false} color="processing">{t('pages_start')}</Tag> : null}
                </span>
                <span className="dashboard-pages-overview__story">
                  {s.titles.length ? s.titles.slice(0, 3).join(' · ') : t('pages_empty')}
                  {s.titles.length > 3 ? ` · ${t('pages_more', { count: s.titles.length - 3 })}` : ''}
                </span>
              </span>
            </button>
          </li>
        ))}
        {!readOnly && onCreate ? (
          <li>
            <button type="button" className="dashboard-pages-overview__card dashboard-pages-overview__card--add" onClick={onCreate}>
              <PlusOutlined />
              <span>{t('pages_add')}</span>
            </button>
          </li>
        ) : null}
      </ol>
    </section>
  );
}
