'use client';

import React from 'react';
import { Clock, Database, History, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { notebookRuns } from './ScheduleDialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useEffect, useState } from 'react';

export function NotebookRunbookPanel({
  notebookId,
  dataSourceId,
  dataSourceName,
  rowPreviewLimit,
  onOpenHistory,
  onOpenSchedule,
}: {
  notebookId: string;
  dataSourceId: string | null;
  dataSourceName?: string | null;
  rowPreviewLimit: number;
  onOpenHistory: () => void;
  onOpenSchedule: () => void;
}) {
  const t = useTranslations('notebooks');
  const ee = isEnterpriseEdition();
  const [scheduleLabel, setScheduleLabel] = useState<string | null>(null);
  const [loadingSchedule, setLoadingSchedule] = useState(false);

  useEffect(() => {
    if (!ee || !notebookId) return;
    let live = true;
    setLoadingSchedule(true);
    void notebookRuns.schedule(notebookId)
      .then((res) => {
        if (!live) return;
        if (!res.schedule?.enabled) {
          setScheduleLabel(t('runbook_schedule_off'));
          return;
        }
        const f = res.schedule.frequency;
        setScheduleLabel(t(`schedule_${f}` as 'schedule_daily'));
      })
      .catch(() => { if (live) setScheduleLabel(null); })
      .finally(() => { if (live) setLoadingSchedule(false); });
    return () => { live = false; };
  }, [ee, notebookId, t]);

  return (
    <AicserUi>
      <div className="nb-side__body nb-runbook">
        <p className="nb-side__hint m-0 text-sm text-muted-foreground">{t('runbook_intro')}</p>
        <ul className="nb-runbook__actions">
          <li>
            <Button variant="ghost" className="nb-runbook__btn w-full justify-start" onClick={onOpenHistory}>
              <History />
              {t('version_history')}
            </Button>
          </li>
          {ee ? (
            <li>
              <Button variant="ghost" className="nb-runbook__btn w-full justify-start" onClick={onOpenSchedule}>
                <Clock />
                {t('schedule_menu')}
                {loadingSchedule ? <Spinner className="nb-runbook__spin" /> : scheduleLabel ? (
                  <span className="nb-runbook__meta text-muted-foreground">{scheduleLabel}</span>
                ) : null}
              </Button>
            </li>
          ) : null}
        </ul>
        {dataSourceId ? (
          <div className="nb-runbook__section">
            <p className="nb-runbook__section-title m-0 font-medium">{t('runbook_governance')}</p>
            <p className="nb-side__hint m-0 text-sm text-muted-foreground">{dataSourceName ?? t('runbook_source')}</p>
            <Link href={`/data/sources/${encodeURIComponent(dataSourceId)}`} className="nb-runbook__link">
              <Database className="size-4" /> {t('runbook_open_source')}
            </Link>
            <Link href={`/semantic-layer/sources/${encodeURIComponent(dataSourceId)}`} className="nb-runbook__link">
              <ShieldCheck className="size-4" /> {t('runbook_semantic')}
            </Link>
          </div>
        ) : (
          <p className="nb-side__hint m-0 text-sm text-muted-foreground">{t('runbook_pick_source')}</p>
        )}
        <div className="nb-runbook__section">
          <p className="nb-runbook__section-title m-0 font-medium">{t('runbook_execution')}</p>
          <p className="nb-side__hint m-0 text-sm text-muted-foreground">{t('runbook_row_limit', { n: rowPreviewLimit })}</p>
          <p className="nb-side__hint m-0 text-sm text-muted-foreground">{t('runbook_python_note')}</p>
        </div>
      </div>
    </AicserUi>
  );
}
