'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Progress } from '@/components/aicser-ui/progress';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import type { DashboardBuildProgress } from '../hooks/useDashboardBuildProgress';

type Props = {
  progress: DashboardBuildProgress;
  isConnected?: boolean;
  transport?: 'sse' | 'poll' | null;
};

export function DashboardBuildLiveBanner({ progress, isConnected, transport }: Props) {
  const t = useTranslations('dashboards_page');
  const readyCount =
    progress.widgets_ready?.filter((w) => w.status !== 'failed').length ?? 0;
  const target = progress.target_widgets ?? progress.sections?.length ?? 0;
  const pct = Math.round(
    progress.percent ??
      (target > 0 ? Math.min(100, (readyCount / target) * 100) : 0),
  );
  const countLabel = target > 0 ? `${readyCount}/${target}` : `${readyCount}`;

  return (
    <AicserUi>
      <Alert
        variant="info"
        className="mb-3"
        title={
          <span className="flex flex-wrap items-center gap-2">
            <strong>{t('build_live_title')}</strong>
            {progress.dashboard_name ? (
              <span className="text-xs opacity-80">{progress.dashboard_name}</span>
            ) : null}
            {isConnected ? (
              <Badge>
                <Spinner className="size-3" />
                {transport === 'poll' ? t('build_live_syncing') : t('build_live_connected')}
              </Badge>
            ) : null}
          </span>
        }
      >
        <div className="mt-1 space-y-2">
          <div className="text-xs text-muted-foreground">
            {progress.message || t('build_live_subtitle')}
          </div>
          <div className="flex items-center gap-2">
            <Progress
              value={pct}
              tone={progress.status === 'failed' ? 'danger' : 'default'}
              aria-label={countLabel}
              className="flex-1"
            />
            <span className="text-xs tabular-nums text-muted-foreground">{countLabel}</span>
          </div>
        </div>
      </Alert>
    </AicserUi>
  );
}

export default DashboardBuildLiveBanner;
