'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { RefreshCw } from 'lucide-react';
import { getRefreshSettings, runRefresh, saveRefreshSettings, type RefreshSettings } from '@/api/dataSourceRefresh';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Label } from '@/components/aicser-ui/label';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { ScheduleButton } from '@/components/schedule/ScheduleButton';
import type { ScheduleRule } from '@/lib/schedule/rule';
import { notify } from '@/lib/ui/notify';
import { plainError } from '@/lib/ui/plainError';

const POLL_MS = 4000;
/** Days, saved when the field is left (empty: no window). */
function WindowInput({ id, saved, placeholder, suffix, disabled, onSave }: {
  id: string; saved: number | null; placeholder: string; suffix: string; disabled: boolean;
  onSave: (days: number | null) => void;
}) {
  const [value, setValue] = useState<number | null>(saved);
  return (
    <NumberInput
      id={id}
      className="w-40"
      min={1}
      max={3650}
      placeholder={placeholder}
      value={value}
      suffix={suffix}
      disabled={disabled}
      onChange={setValue}
      onBlur={() => { if (value !== saved) onSave(value); }}
    />
  );
}

export const refreshKey = (id: string) => ['data-source-refresh', id] as const;

/** The source's own refresh: when it runs (re-reads its tables, refreshes saved views, re-runs dashboards on it),
 * the moving date window its widgets can read, and whether admins hear about a failed run. */
export function DataSourceRefreshCard({ dataSourceId }: { dataSourceId: string }) {
  const t = useTranslations('data_source_refresh');
  const format = useFormatter();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: refreshKey(dataSourceId),
    queryFn: () => getRefreshSettings(dataSourceId),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? POLL_MS : false),
  });
  const info = query.data;
  const fail = (e: unknown) => notify.error(plainError(e));

  const save = useMutation({
    mutationFn: (patch: Partial<{ rule: ScheduleRule | null; window_days: number | null; notify: boolean }>) => {
      const cur = info as RefreshSettings;
      return saveRefreshSettings(dataSourceId, {
        rule: 'rule' in patch ? patch.rule ?? null : ((cur.rule as ScheduleRule | null | undefined) ?? null),
        window_days: 'window_days' in patch ? patch.window_days ?? null : cur.window_days ?? null,
        notify: patch.notify ?? cur.notify,
        enabled: true,
      });
    },
    onSuccess: (next) => qc.setQueryData(refreshKey(dataSourceId), next),
  });
  const run = useMutation({
    mutationFn: () => runRefresh(dataSourceId),
    onSuccess: (r) => {
      if (r.success === false) notify.error(r.reason ?? t('failed'));
      void qc.invalidateQueries({ queryKey: refreshKey(dataSourceId) });
    },
    onError: fail,
  });

  if (!info) return null;
  const canEdit = info.can_edit;
  const running = info.status === 'running' || run.isPending;
  const when = (iso?: string | null) => (iso ? format.relativeTime(new Date(iso)) : null);
  const last = when(info.last_success_at);
  const next = info.enabled && info.rule ? when(info.next_run_at) : null;

  return (
    <Card className="page-section-card">
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="m-0 flex-1 text-sm font-medium">{t('title')}</h3>
          {info.status === 'failed' ? <Badge variant="destructive">{t('failed')}</Badge> : null}
          {info.stale && info.status !== 'failed' ? <Badge variant="warning">{t('behind')}</Badge> : null}
          {canEdit ? (
            <Button size="sm" variant="outline" disabled={running} onClick={() => run.mutate()}>
              {running ? <Spinner /> : <RefreshCw />}
              {running ? t('running') : t('run_now')}
            </Button>
          ) : null}
        </div>
        <p className="m-0 text-sm text-muted-foreground">
          {last ? t('last', { when: last }) : t('never')}
          {next ? ` · ${t('next', { when: next })}` : ''}
        </p>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex items-center gap-2">
            <span className="text-sm">{t('schedule')}</span>
            <ScheduleButton
              rule={(info.rule as ScheduleRule | null | undefined) ?? null}
              kind="refresh"
              subjectId={dataSourceId}
              label={t('schedule_title')}
              offLabel={t('manual')}
              disabled={!canEdit}
              onSave={(rule) => save.mutateAsync({ rule })}
            />
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor={`refresh-window-${dataSourceId}`} className="text-sm font-normal">{t('window')}</Label>
            <WindowInput
              key={info.window_days ?? 'none'}
              id={`refresh-window-${dataSourceId}`}
              saved={info.window_days ?? null}
              placeholder={t('window_none')}
              suffix={t('days')}
              disabled={!canEdit || save.isPending}
              onSave={(days) => save.mutate({ window_days: days }, { onError: fail })}
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch
              id={`refresh-notify-${dataSourceId}`}
              checked={info.notify}
              disabled={!canEdit || save.isPending}
              onCheckedChange={(on) => save.mutate({ notify: on }, { onError: fail })}
            />
            <Label htmlFor={`refresh-notify-${dataSourceId}`} className="text-sm font-normal">{t('notify')}</Label>
          </div>
        </div>
        <p className="m-0 text-xs text-muted-foreground">
          {info.window ? t('window_hint_set', { start: info.window.start, end: info.window.end }) : t('window_hint')}
        </p>
      </CardContent>
    </Card>
  );
}
