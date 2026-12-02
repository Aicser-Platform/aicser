'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { publicFeedPostUrl } from '@/app/(dashboard)/feed/utils/dashboardFeedBridge';
import type { DashboardRemixConfig } from '../utils/remixSnapshotHydration';

type Props = {
  remix: DashboardRemixConfig;
  dashboardTitle?: string;
};

/** Studio banner for dashboards forked from Discover via Remix. */
export function DashboardRemixBanner({ remix, dashboardTitle }: Props) {
  const t = useTranslations('dashboards');

  return (
    <AicserUi>
      <Alert
        variant="info"
        className="dashboard-remix-banner"
        title={t('remix_banner_title')}
        action={
          remix.feedPostId ? (
            <Link href={publicFeedPostUrl(remix.feedPostId)}>
              <Button size="sm">{t('remix_banner_view_source')}</Button>
            </Link>
          ) : null
        }
      >
        <span>
          {t('remix_banner_desc', { name: dashboardTitle || t('default_title') })}{' '}
          {remix.snapshotVersion
            ? t('remix_banner_version', { version: remix.snapshotVersion })
            : null}{' '}
          {remix.feedPostId ? (
            <Link href={publicFeedPostUrl(remix.feedPostId)}>{t('remix_banner_view_source')}</Link>
          ) : null}
        </span>
      </Alert>
    </AicserUi>
  );
}

export default DashboardRemixBanner;
