'use client';

import React, { useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { DashboardFreshness } from '@/types/dashboard';
import { chartService } from '../services/chartService';

const RECHECK_MS = 5 * 60_000;

/** How fresh the data is, from the sources' own refresh schedules: shown only when a source has one. Quiet when
 * fresh; a warning when a source's last refresh failed or it is well behind. Signed-in viewers see each source. */
export function DataFreshnessBadge({ dashboardId, embedToken, refreshKey }: {
  dashboardId: string;
  embedToken?: string;
  /** Changes when the dashboard reloads its data: read again. */
  refreshKey?: unknown;
}) {
  const t = useTranslations('dashboards');
  const format = useFormatter();
  const [info, setInfo] = useState<DashboardFreshness | null>(null);

  useEffect(() => {
    let live = true;
    const load = () => chartService.getFreshness(dashboardId, { embedToken }).then((r) => { if (live) setInfo(r); });
    void load();
    const timer = window.setInterval(load, RECHECK_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [dashboardId, embedToken, refreshKey]);

  if (!info?.scheduled) return null;
  const when = (iso: string | null | undefined) => (iso ? format.relativeTime(new Date(iso)) : null);
  const updated = when(info.last_refreshed_at);
  const label = info.stale ? t('freshness_stale') : updated ? t('freshness_updated', { when: updated }) : null;
  if (!label) return null;
  const sources = (info.sources ?? []).filter((s) => s.scheduled);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant={info.stale ? 'warning' : 'outline'} tabIndex={0} className="shrink-0 font-normal">
          {label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        {sources.length ? (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {sources.map((s) => (
              <li key={s.data_source_id}>
                {s.status === 'failed'
                  ? t('freshness_source_failed', { name: s.name })
                  : s.last_success_at
                    ? t('freshness_source_updated', { name: s.name, when: when(s.last_success_at) ?? '' })
                    : t('freshness_source_waiting', { name: s.name })}
                {s.next_run_at ? ` · ${t('freshness_next', { when: when(s.next_run_at) ?? '' })}` : ''}
              </li>
            ))}
          </ul>
        ) : (
          t('freshness_tip')
        )}
      </TooltipContent>
    </Tooltip>
  );
}
