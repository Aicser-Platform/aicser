'use client';

import React, { useEffect, useState } from 'react';
import { Compass, RefreshCw, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { feedPostUrl } from '@/app/(dashboard)/feed/utils/dashboardFeedBridge';
import { useUiText } from '@/lib/i18n/uiText';

type Props = {
  feedPostId: string;
  dashboardTitle?: string;
  snapshotVersion?: number;
  snapshotOutdated?: boolean;
  onUpdateSnapshot?: () => void;
  updatingSnapshot?: boolean;
};

/** Studio banner when a dashboard is linked to a feed publication. Collapses to a pill on dismiss; re-expands when the outdated version actually changes. */
export function DashboardFeedStudioBanner({
  feedPostId,
  snapshotVersion,
  snapshotOutdated = false,
  onUpdateSnapshot,
  updatingSnapshot = false,
}: Props) {
  const uiText = useUiText();
  const t = useTranslations('feed');
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(false);
  }, [snapshotVersion, snapshotOutdated]);

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        className="flex items-center gap-2 rounded-md border border-border-light bg-bg-container px-3 py-1.5 text-xs text-text-secondary hover:text-text hover:border-border transition-colors"
      >
        <Compass className={`size-3.5 ${snapshotOutdated ? 'text-amber-500' : 'text-text-tertiary'}`} />
        {snapshotOutdated ? t('studio_feed_snapshot_outdated_title') : t('studio_feed_linked_title')}
      </button>
    );
  }

  return (
    <AicserUi>
      <div
        className={`flex items-center gap-2 rounded-md border px-3 py-1.5 ${
          snapshotOutdated
            ? 'border-amber-500/30 bg-amber-500/10'
            : 'border-border-light bg-bg-container'
        }`}
      >
        <Compass className={`size-3.5 shrink-0 ${snapshotOutdated ? 'text-amber-500' : 'text-text-tertiary'}`} />
        <span className="text-xs text-text-secondary truncate flex-1 min-w-0">
          {snapshotOutdated ? t('studio_feed_snapshot_outdated_title') : t('studio_feed_linked_title')}
          {snapshotVersion ? <span className="text-text-tertiary"> · v{snapshotVersion}</span> : null}
          {' · '}
          <Link href={feedPostUrl(feedPostId)} className="text-brand hover:text-brand-hover">
            {t('studio_feed_view_post')}
          </Link>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {onUpdateSnapshot ? (
            <Button size="sm" disabled={updatingSnapshot} onClick={onUpdateSnapshot}>
              {updatingSnapshot ? <Spinner className="size-3.5" /> : <RefreshCw />}
              {t('update_feed_snapshot')}
            </Button>
          ) : null}
          <Link href={feedPostUrl(feedPostId)}>
            <Button size="sm">
              {t('view_in_feed')}
            </Button>
          </Link>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={uiText("Dismiss")}
            onClick={() => setCollapsed(true)}
          >
            <X />
          </Button>
        </div>
      </div>
    </AicserUi>
  );
}

export default DashboardFeedStudioBanner;
