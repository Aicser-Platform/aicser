'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Field, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { UiText } from '@/lib/i18n/uiText';

/**
 * "Watch this number": an alert on a saved chart's number, or on one number column of an AI
 * answer. It runs as the person who set it (their row and column security), checks on a schedule,
 * and when it fires says what moved it — see server/ee/modules/alerts (POST /alerts/watch).
 */
export type WatchTarget =
  | { kind: 'chart'; chartId: string; title?: string; currentValue?: number | null }
  | {
      kind: 'answer';
      sql: string;
      dataSourceId: string;
      projectId?: string | null;
      title?: string;
      numberColumns: string[];
      currentValues?: Record<string, number>;
      /** The Ask conversation the answer is in: the alert reports there when it fires, reminds or recovers. */
      conversationId?: string | null;
    };

const EVERY = [15, 60, 240, 1440];

export function WatchNumberModal({ open, target, onClose }: { open: boolean; target: WatchTarget | null; onClose: () => void }) {
  const t = useTranslations('alerts_watch');
  const message = notify;
  const [direction, setDirection] = useState<'above' | 'below'>('below');
  const [column, setColumn] = useState<string | undefined>();
  const [threshold, setThreshold] = useState<number | null>(null);
  const [every, setEvery] = useState(60);
  const [email, setEmail] = useState(false);
  const [emails, setEmails] = useState('');
  const [teams, setTeams] = useState(false);
  const [teamsUrl, setTeamsUrl] = useState('');
  const [telegram, setTelegram] = useState(false);
  const [saving, setSaving] = useState(false);

  const current = useMemo(() => {
    if (!target) return null;
    if (target.kind === 'chart') return target.currentValue ?? null;
    return column ? target.currentValues?.[column] ?? null : null;
  }, [target, column]);

  useEffect(() => {
    if (!open || !target) return;
    setDirection('below');
    setEvery(60);
    setEmail(false);
    setTeams(false);
    setTelegram(false);
    const first = target.kind === 'answer' ? target.numberColumns[0] : undefined;
    setColumn(first);
    const start = target.kind === 'chart' ? target.currentValue : first ? target.currentValues?.[first] : undefined;
    // A sensible starting line: 10% below today's value (the usual "tell me if it drops").
    setThreshold(typeof start === 'number' && Number.isFinite(start) ? Math.round(start * 0.9 * 100) / 100 : null);
  }, [open, target]);

  const save = async () => {
    if (!target || threshold == null) return;
    const channels: Array<Record<string, unknown>> = [];
    const list = emails.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
    if (email && list.length) channels.push({ type: 'email', emails: list });
    if (teams && teamsUrl.trim()) channels.push({ type: 'teams', url: teamsUrl.trim() });
    if (telegram) channels.push({ type: 'telegram' });
    const common = {
      threshold_operator: direction === 'above' ? '>' : '<',
      threshold_value: threshold,
      check_every_minutes: every,
      channels,
    };
    const body =
      target.kind === 'chart'
        ? { ...common, chart_id: target.chartId }
        : {
            ...common,
            sql: target.sql,
            data_source_id: target.dataSourceId,
            value_column: column,
            project_id: target.projectId ?? undefined,
            conversation_id: target.conversationId ?? undefined,
            name: `${target.title || column} ${direction === 'above' ? '>' : '<'} ${threshold}`,
          };
    setSaving(true);
    try {
      await fetchApi('alerts/watch', { method: 'POST', body: JSON.stringify(body) });
      message.success(t('saved'));
      onClose();
    } catch (e) {
      message.error(e instanceof Error && e.message ? e.message : t('save_failed'));
    } finally {
      setSaving(false);
    }
  };

  const cannotSave = threshold == null || (target?.kind === 'answer' && !column) || saving;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        {open && target ? (
          <AicserUi>
            <div className="flex flex-col gap-4">
              <p className="m-0 text-sm text-muted-foreground">
                {target.title ? t('intro_named', { name: target.title }) : t('intro')}
              </p>
              {target.kind === 'answer' ? (
                <Field>
                  <FieldLabel htmlFor="watch-number">{t('number')}</FieldLabel>
                  <NativeSelect
                    id="watch-number"
                    className="w-full"
                    value={column ?? ''}
                    onChange={(e) => setColumn(e.target.value)}
                  >
                    {target.numberColumns.map((c) => (
                      <NativeSelectOption key={c} value={c}>{c}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor="watch-threshold">{t('when')}</FieldLabel>
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented
                    label={t('when')}
                    value={direction}
                    onChange={setDirection}
                    options={[
                      { label: t('drops_below'), value: 'below' },
                      { label: t('goes_above'), value: 'above' },
                    ]}
                  />
                  <NumberInput id="watch-threshold" className="flex-1" value={threshold} onChange={setThreshold} />
                </div>
                {current != null ? <FieldDescription>{t('now_is', { value: current.toLocaleString() })}</FieldDescription> : null}
              </Field>
              <Field>
                <FieldLabel htmlFor="watch-every">{t('check_every')}</FieldLabel>
                <NativeSelect
                  id="watch-every"
                  className="w-full"
                  value={String(every)}
                  onChange={(e) => setEvery(Number(e.target.value))}
                >
                  {EVERY.map((m) => (
                    <NativeSelectOption key={m} value={String(m)}>{t(`every_${m}` as never)}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel>{t('tell_me')}</FieldLabel>
                <div className="flex flex-col gap-2">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={email} onCheckedChange={(checked) => setEmail(checked === true)} />
                    {t('channel_email')}
                  </label>
                  {email ? <Input id="watch-emails" value={emails} onChange={(e) => setEmails(e.target.value)} placeholder={t('emails_placeholder')} /> : null}
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={teams} onCheckedChange={(checked) => setTeams(checked === true)} />
                    {t('channel_teams')}
                  </label>
                  {teams ? <Input id="watch-teams" value={teamsUrl} onChange={(e) => setTeamsUrl(e.target.value)} placeholder="https://…webhook.office.com/…" /> : null}
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={telegram} onCheckedChange={(checked) => setTelegram(checked === true)} />
                    {t('channel_telegram')}
                  </label>
                </div>
                <FieldDescription>{t('in_app_always')}</FieldDescription>
              </Field>
            </div>
          </AicserUi>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}><UiText s="Cancel" /></Button>
          <Button disabled={cannotSave} onClick={() => void save()}>
            {saving ? <Spinner /> : null}
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
