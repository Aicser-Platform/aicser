'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Play, RefreshCw } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { fetchApi } from '@/utils/api';
import { notify } from '@/lib/ui/notify';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { Separator } from '@/components/aicser-ui/separator';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';

type Frequency = 'hourly' | 'daily' | 'weekdays' | 'weekly';
export type Schedule = {
  enabled: boolean; frequency: Frequency; hour: number; minute: number; weekday: number; timezone: string;
  notify: 'failure' | 'always' | 'never'; timeout_s: number;
  run_parameters?: Record<string, unknown>;
  next_run_at?: string | null; last_run_at?: string | null; last_status?: string | null;
};
export type RunSummary = {
  id: string; trigger: 'schedule' | 'manual'; status: 'queued' | 'running' | 'ok' | 'failed'; error?: string | null;
  duration_ms?: number | null; created_at?: string | null; finished_at?: string | null;
};

export type DocumentRunsApi = {
  schedule: (id: string) => Promise<{ schedule: Schedule | null; enabled: boolean }>;
  save: (id: string, s: Schedule) => Promise<{ schedule: Schedule; enabled: boolean }>;
  remove: (id: string) => Promise<void>;
  runNow: (id: string) => Promise<RunSummary>;
  runs: (id: string) => Promise<{ items: RunSummary[] }>;
  run: (id: string, runId: string) => Promise<RunSummary & { outputs: Record<string, unknown> }>;
};

function createRunsApi(apiPrefix: 'notebook-runs' | 'workbook-runs'): DocumentRunsApi {
  const base = (id: string) => `/api/${apiPrefix}/${encodeURIComponent(id)}`;
  return {
    schedule: (id) => fetchApi(`${base(id)}/schedule`),
    save: (id, s) => fetchApi(`${base(id)}/schedule`, { method: 'PUT', body: JSON.stringify(s) }),
    remove: (id) => fetchApi(`${base(id)}/schedule`, { method: 'DELETE' }),
    runNow: (id) => fetchApi(`${base(id)}/run`, { method: 'POST' }),
    runs: (id) => fetchApi(`${base(id)}/runs`),
    run: (id, runId) => fetchApi(`${base(id)}/runs/${encodeURIComponent(runId)}`),
  };
}

export const notebookRuns = createRunsApi('notebook-runs');
export const workbookRuns = createRunsApi('workbook-runs');

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function zones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

const STATUS_BADGE = { ok: 'default', failed: 'destructive', running: 'outline', queued: 'secondary' } as const;

/**
 * Run a notebook on a schedule (Enterprise). It runs the saved notebook with the owner's
 * access in a sandbox on the server; results stay with each run and can be shown in the notebook.
 */
export function ScheduleDialog({
  open, documentId, notebookId, canEdit, onClose, onShowRun, defaultRunParameters,
  runsApi = notebookRuns,
  translationNamespace = 'notebooks',
  explainKey = 'schedule_explain',
}: {
  open: boolean;
  documentId?: string;
  notebookId?: string;
  canEdit: boolean;
  onClose: () => void;
  onShowRun: (runId: string) => void;
  defaultRunParameters?: Record<string, unknown>;
  runsApi?: DocumentRunsApi;
  translationNamespace?: 'notebooks' | 'sheets';
  explainKey?: string;
}) {
  const docId = documentId ?? notebookId ?? '';
  const t = useTranslations(translationNamespace);
  const format = useFormatter();
  const message = notify;
  const [loading, setLoading] = useState(true);
  const [enabledOnServer, setEnabledOnServer] = useState(true);
  const [draft, setDraft] = useState<Schedule | null>(null);
  const [saved, setSaved] = useState<Schedule | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const zoneOptions = useMemo(() => zones().map((z) => ({ value: z, label: z.replace(/_/g, ' ') })), []);

  const load = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([runsApi.schedule(docId), runsApi.runs(docId)]);
      setEnabledOnServer(s.enabled);
      setSaved(s.schedule);
      setDraft(s.schedule ?? { enabled: true, frequency: 'daily', hour: 7, minute: 0, weekday: 0, timezone: browserZone(), notify: 'failure', timeout_s: 600 });
      setRuns(r.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('schedule_load_failed'));
    } finally {
      setLoading(false);
    }
  }, [docId, message, runsApi, t]);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void load();
  }, [open, load]);

  const active = runs.some((r) => r.status === 'queued' || r.status === 'running');
  useEffect(() => {
    if (!open || !active) return;
    const timer = window.setInterval(() => {
      runsApi.runs(docId).then((r) => setRuns(r.items)).catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [docId, open, active, runsApi]);

  const patch = (p: Partial<Schedule>) => setDraft((d) => (d ? { ...d, ...p } : d));

  const save = async () => {
    if (!draft) return;
    setBusy('save');
    try {
      const res = await runsApi.save(docId, { ...draft, run_parameters: defaultRunParameters ?? draft.run_parameters ?? {} });
      setSaved(res.schedule);
      setDraft(res.schedule);
      message.success(res.schedule.enabled ? t('schedule_saved') : t('schedule_paused'));
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('schedule_save_failed'));
    } finally {
      setBusy(null);
    }
  };

  const runNow = async () => {
    setBusy('run');
    try {
      const run = await runsApi.runNow(docId);
      setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
      message.info(t('schedule_run_started'));
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('schedule_run_failed'));
    } finally {
      setBusy(null);
    }
  };

  const when = (iso?: string | null) => (iso ? format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const weekdays = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    value: String(d), label: format.dateTime(new Date(Date.UTC(2024, 0, 1 + d)), { weekday: 'long', timeZone: 'UTC' }),
  }));

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-[620px]">
        <DialogHeader>
          <DialogTitle>{t('schedule_title')}</DialogTitle>
        </DialogHeader>
        {open && (loading || !draft) ? <Spinner /> : draft ? (
          <div className="flex flex-col gap-3">
            {!enabledOnServer ? <Alert variant="info" title={t('schedule_not_set_up')} /> : null}
            <p className="m-0 text-sm text-muted-foreground">{t(explainKey)}</p>
            {canEdit ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Switch checked={draft.enabled} onCheckedChange={(v) => patch({ enabled: v })} disabled={!enabledOnServer} aria-label={t('schedule_on')} />
                  <span>{t('schedule_on')}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <NativeSelect
                    className="w-40"
                    aria-label={t('schedule_title')}
                    value={draft.frequency}
                    onChange={(e) => patch({ frequency: e.target.value as Frequency })}
                  >
                    {(['hourly', 'daily', 'weekdays', 'weekly'] as Frequency[]).map((f) => (
                      <NativeSelectOption key={f} value={f}>{t(`schedule_${f}`)}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                  {draft.frequency === 'weekly' ? (
                    <NativeSelect
                      className="w-[150px]"
                      aria-label={t('schedule_weekly')}
                      value={String(draft.weekday)}
                      onChange={(e) => patch({ weekday: Number(e.target.value) })}
                    >
                      {weekdays.map((d) => <NativeSelectOption key={d.value} value={d.value}>{d.label}</NativeSelectOption>)}
                    </NativeSelect>
                  ) : null}
                  {draft.frequency === 'hourly' ? (
                    <div className="flex items-center gap-2">
                      <span>{t('schedule_at_minute')}</span>
                      <NumberInput className="w-20" min={0} max={59} value={draft.minute} onChange={(v) => patch({ minute: Number(v ?? 0) })} aria-label={t('schedule_at_minute')} />
                    </div>
                  ) : (
                    <Input
                      type="time"
                      step={300}
                      className="w-[120px]"
                      aria-label={t('schedule_title')}
                      value={`${pad2(draft.hour)}:${pad2(draft.minute)}`}
                      onChange={(e) => {
                        const [h, m] = e.target.value.split(':').map(Number);
                        if (Number.isFinite(h) && Number.isFinite(m)) patch({ hour: h, minute: m });
                      }}
                    />
                  )}
                  <Combobox
                    className="w-[220px]"
                    value={draft.timezone}
                    options={zoneOptions}
                    aria-label={t('schedule_title')}
                    onChange={(v) => patch({ timezone: v })}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span>{t('schedule_notify')}</span>
                  <NativeSelect
                    className="w-[220px]"
                    aria-label={t('schedule_notify')}
                    value={draft.notify}
                    onChange={(e) => patch({ notify: e.target.value as Schedule['notify'] })}
                  >
                    {(['failure', 'always', 'never'] as const).map((n) => (
                      <NativeSelectOption key={n} value={n}>{t(`schedule_notify_${n}`)}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                {saved?.enabled && saved.next_run_at ? <p className="m-0 text-sm text-muted-foreground">{t('schedule_next', { when: when(saved.next_run_at) })}</p> : null}
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy === 'save' || (!enabledOnServer && draft.enabled)} onClick={() => void save()}>
                    {busy === 'save' ? <Spinner /> : null}
                    {t('schedule_save')}
                  </Button>
                  <Button variant="outline" disabled={busy === 'run' || !enabledOnServer || active} onClick={() => void runNow()}>
                    {busy === 'run' ? <Spinner /> : <Play />}
                    {t('schedule_run_now')}
                  </Button>
                </div>
              </>
            ) : saved ? <p className="m-0">{t('schedule_view_only')}</p> : null}
            <div className="flex items-center gap-3">
              <Separator className="flex-1" />
              <span className="text-xs text-muted-foreground">{t('schedule_runs')}</span>
              <Separator className="flex-1" />
            </div>
            {!runs.length ? <Empty description={t('schedule_no_runs')} /> : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {runs.map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={STATUS_BADGE[r.status]}>{t(`run_status_${r.status}`)}</Badge>
                        <span>{when(r.finished_at || r.created_at)}</span>
                        <span className="text-muted-foreground">· {r.trigger === 'schedule' ? t('run_trigger_schedule') : t('run_trigger_manual')}</span>
                        {r.duration_ms ? <span className="text-muted-foreground">· {(r.duration_ms / 1000).toFixed(1)} s</span> : null}
                      </div>
                      {r.error ? <p className="nb-run-error m-0 text-destructive">{r.error}</p> : null}
                    </div>
                    {r.status === 'ok' || r.status === 'failed' ? (
                      <Button size="sm" variant="outline" onClick={() => onShowRun(r.id)}>{t('schedule_show_results')}</Button>
                    ) : (
                      <RefreshCw className="size-4 animate-spin text-muted-foreground" />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
