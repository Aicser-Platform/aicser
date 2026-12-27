'use client';

import React, { useEffect, useState } from 'react';
import { Copy, Eye, X } from 'lucide-react';
import type { Dayjs } from 'dayjs';
import { useFormatter, useTranslations } from 'next-intl';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { notify } from '@/lib/ui/notify';
import { GuidedForm, GuidedStep, GuidedSummary } from '@/components/guided/GuidedForm';
import { ScheduleWhen } from '@/components/guided/ScheduleWhen';
import { EMAIL_REGEX, normalizeScheduleType } from '../hooks/useAutomationManager';
import { useUiText } from '@/lib/i18n/uiText';
import type { DashboardSavedView } from '@/types/dashboard';
import { chartService } from '../services/chartService';
import { useDashboardStore } from '../stores/useDashboardStore';
import { readParameters } from '../utils/dashboardParameters';

export type DashboardEmailForm = {
  scheduleAt: Dayjs | null;
  frequency: string;
  recipients: string[];
  subject: string;
  body: string;
  dataSourceId: string | null;
  refreshDataBeforeSend: boolean;
  attachPdfReport?: boolean;
  /** The saved view the report shows. */
  viewId?: string | null;
  /** One copy of the report per value of this parameter. */
  burstParameterId?: string | null;
};

/** The report's saved view and one copy per parameter value (shown while the PDF report is attached). */
function ReportOptions({ form, patch }: { form: DashboardEmailForm; patch: (p: Partial<DashboardEmailForm>) => void }) {
  const t = useTranslations('dashboard_tabs');
  const dashboardId = useDashboardStore((s) => s.activeDashboardId);
  const config = useDashboardStore((s) => s.dashboards.find((d) => String(d.id) === String(dashboardId))?.config);
  const parameters = readParameters(config).filter((p) => (p.options?.length ?? 0) > 0 || p.options_from_data);
  const [views, setViews] = useState<DashboardSavedView[]>([]);
  useEffect(() => {
    if (!dashboardId) return;
    let cancelled = false;
    chartService
      .listViews(String(dashboardId))
      .then((list) => {
        if (!cancelled) setViews(list);
      })
      .catch(() => {
        if (!cancelled) setViews([]);
      });
    return () => {
      cancelled = true;
    };
  }, [dashboardId]);
  if (!views.length && !parameters.length) return null;
  return (
    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
      {views.length ? (
        <NativeSelect
          aria-label={t('email_report_view')}
          value={form.viewId ?? ''}
          onChange={(e) => patch({ viewId: e.target.value || null })}
        >
          <NativeSelectOption value="">{t('email_report_view_none')}</NativeSelectOption>
          {views.map((v) => (
            <NativeSelectOption key={v.id} value={v.id}>{v.name}</NativeSelectOption>
          ))}
        </NativeSelect>
      ) : null}
      {parameters.length ? (
        <NativeSelect
          aria-label={t('email_report_copies')}
          value={form.burstParameterId ?? ''}
          onChange={(e) => patch({ burstParameterId: e.target.value || null })}
        >
          <NativeSelectOption value="">{t('email_report_copies_one')}</NativeSelectOption>
          {parameters.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>{t('email_report_copies_per', { name: p.label || p.id })}</NativeSelectOption>
          ))}
        </NativeSelect>
      ) : null}
    </div>
  );
}

/**
 * "Email this dashboard" as three plain questions — when, who, what's in it — with a sentence
 * that says what will happen, the way "New alert" works. Subject, message and the data refresh
 * source are there when wanted, folded away by default.
 */
export function DashboardEmailFields({
  form, setForm, orgMemberEmails, orgMemberLabelMap, isLoadingOrgMembers, dataSourceOptions,
  sharedDashboardUrl, onPreview, onCopyLink,
}: {
  form: DashboardEmailForm;
  setForm: (updater: (prev: DashboardEmailForm) => DashboardEmailForm) => void;
  orgMemberEmails: string[];
  orgMemberLabelMap: Record<string, string>;
  isLoadingOrgMembers: boolean;
  dataSourceOptions: Array<{ value: string; label: string }>;
  sharedDashboardUrl: string;
  onPreview: () => void;
  onCopyLink: () => void;
}) {
  const uiText = useUiText();
  const t = useTranslations('dashboard_tabs');
  const format = useFormatter();
  const message = notify;
  const patch = (p: Partial<DashboardEmailForm>) => setForm((prev) => ({ ...prev, ...p }));
  const frequency = normalizeScheduleType(form.frequency);

  const setRecipients = (values: string[]) => {
    const seen = new Set<string>();
    const kept: string[] = [];
    const rejected: string[] = [];
    for (const raw of values) {
      const email = raw.trim();
      if (!email || seen.has(email.toLowerCase())) continue;
      if (!EMAIL_REGEX.test(email)) {
        rejected.push(email);
        continue;
      }
      seen.add(email.toLowerCase());
      kept.push(email);
    }
    if (rejected.length) message.warning(t('email_invalid', { email: rejected[0] }));
    patch({ recipients: kept });
  };

  const at = form.scheduleAt;
  const time = at ? format.dateTime(at.toDate(), { hour: '2-digit', minute: '2-digit' }) : '';
  const when = !at ? '' : frequency === 'once'
    ? t('email_when_once', { date: format.dateTime(at.toDate(), { dateStyle: 'medium' }), time })
    : frequency === 'weekly'
      ? t('email_when_weekly', { day: format.dateTime(at.toDate(), { weekday: 'long' }), time })
      : frequency === 'monthly'
        ? t('email_when_monthly', { day: at.date(), time })
        : t('email_when_daily', { time });
  const sentence = t('email_sentence', { when, n: form.recipients.length, pdf: form.attachPdfReport ? 'yes' : 'no' });

  const members = orgMemberEmails.map((email) => ({ value: email, label: orgMemberLabelMap[email] || email }));
  const outside = form.recipients
    .filter((email) => !orgMemberEmails.some((m) => m.toLowerCase() === email.toLowerCase()))
    .map((email) => ({ value: email, label: t('email_outside', { email }) }));

  return (
    <AicserUi>
      <GuidedForm>
        <GuidedStep n={1} title={t('email_step_when')}>
          <div className="flex flex-wrap items-start gap-2">
            <NativeSelect
              aria-label={t('email_step_when')}
              className="w-[150px]"
              value={frequency}
              onChange={(e) => patch({ frequency: e.target.value })}
            >
              {(['once', 'daily', 'weekly', 'monthly'] as const).map((f) => (
                <NativeSelectOption key={f} value={f}>{t(`email_freq_${f}`)}</NativeSelectOption>
              ))}
            </NativeSelect>
            <ScheduleWhen frequency={frequency} value={form.scheduleAt} onChange={(v) => patch({ scheduleAt: v })} />
          </div>
        </GuidedStep>

        <GuidedStep n={2} title={t('email_step_who')} hint={t('email_who_hint')}>
          <RecipientTags
            value={form.recipients}
            options={[...members, ...outside]}
            loading={isLoadingOrgMembers}
            placeholder={t('email_who_placeholder')}
            onChange={setRecipients}
          />
        </GuidedStep>

        <GuidedStep n={3} title={t('email_step_what')}>
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span>{t('email_link')}</span>
            <Button size="sm" onClick={onPreview} disabled={!sharedDashboardUrl}><Eye />{t('preview')}</Button>
            <Button size="sm" variant="outline" onClick={onCopyLink} disabled={!sharedDashboardUrl}><Copy />{t('copy')}</Button>
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm">
            <Checkbox checked={Boolean(form.attachPdfReport)} onCheckedChange={(c) => patch({ attachPdfReport: c === true })} />
            {t('email_attach_pdf')}
          </label>
          {form.attachPdfReport ? <ReportOptions form={form} patch={patch} /> : null}
          <label className="mt-2 flex items-center gap-2 text-sm">
            <Checkbox checked={form.refreshDataBeforeSend} onCheckedChange={(c) => patch({ refreshDataBeforeSend: c === true })} />
            {t('email_refresh')}
          </label>
          {form.refreshDataBeforeSend ? (
            <div className="mt-2 flex items-center gap-1">
              <Combobox
                className="min-w-0 flex-1"
                aria-label={t('email_refresh_source')}
                placeholder={t('email_refresh_source')}
                value={form.dataSourceId}
                options={dataSourceOptions}
                onChange={(v) => patch({ dataSourceId: v || null })}
              />
              {form.dataSourceId ? (
                <Button variant="ghost" size="icon-sm" aria-label={uiText("Clear")} onClick={() => patch({ dataSourceId: null })}>
                  <X />
                </Button>
              ) : null}
            </div>
          ) : null}
          {form.refreshDataBeforeSend && !form.dataSourceId ? (
            <p className="guided-form__hint m-0 text-sm text-amber-700">{t('email_refresh_pick')}</p>
          ) : null}
        </GuidedStep>

        <Accordion type="single" collapsible>
          <AccordionItem value="message">
            <AccordionTrigger>{t('email_customise')}</AccordionTrigger>
            <AccordionContent>
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 text-sm text-muted-foreground">{t('schedule_subject')}</span>
                  <Input value={form.subject} onChange={(e) => patch({ subject: e.target.value })} maxLength={255}
                    placeholder={t('schedule_subject_placeholder')} aria-label={t('schedule_subject')} />
                </div>
                <Textarea value={form.body} onChange={(e) => patch({ body: e.target.value })}
                  rows={3} placeholder={t('schedule_message_placeholder')} aria-label={t('schedule_message')} />
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>

        <GuidedSummary missing={form.recipients.length ? undefined : t('email_need_who')}>{sentence}</GuidedSummary>
      </GuidedForm>
    </AicserUi>
  );
}

/** Tags select: pick an org member or type an address. Comma, semicolon, space and Enter commit a token. */
function RecipientTags({
  value,
  options,
  loading,
  placeholder,
  onChange,
}: {
  value: string[];
  options: Array<{ value: string; label: string }>;
  loading: boolean;
  placeholder: string;
  onChange: (values: string[]) => void;
}) {
  const uiText = useUiText();
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const commit = (raw: string) => {
    const parts = raw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    onChange([...value, ...parts]);
    setDraft('');
  };
  const q = draft.trim().toLowerCase();
  const suggestions = options.filter((o) => {
    if (value.some((v) => v.toLowerCase() === o.value.toLowerCase())) return false;
    if (!q) return true;
    return `${o.label} ${o.value}`.toLowerCase().includes(q);
  }).slice(0, 8);

  return (
    <div>
      <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-input px-2 py-1">
        {value.map((email) => (
          <Badge key={email} variant="secondary" className="h-auto gap-1 py-0.5">
            {options.find((o) => o.value.toLowerCase() === email.toLowerCase())?.label || email}
            <button
              type="button"
              aria-label={uiText("Remove")}
              onClick={() => onChange(value.filter((v) => v !== email))}
            >
              <X className="size-3" />
            </button>
          </Badge>
        ))}
        <input
          className="h-6 min-w-[8rem] flex-1 bg-transparent text-sm outline-none"
          value={draft}
          placeholder={value.length ? '' : placeholder}
          aria-label={placeholder}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            if (draft.trim()) commit(draft);
            setOpen(false);
          }}
          onChange={(e) => {
            const next = e.target.value;
            if (/[,;\s]$/.test(next)) commit(next);
            else setDraft(next);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(draft);
            } else if (e.key === 'Backspace' && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
        />
        {loading ? <Spinner className="size-3.5" /> : null}
      </div>
      {open && suggestions.length > 0 ? (
        <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border bg-popover p-1 shadow-md">
          {suggestions.map((o) => (
            <button
              key={o.value}
              type="button"
              className="block w-full rounded-md px-2 py-1 text-left text-sm hover:bg-muted"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChange([...value, o.value])}
            >
              {o.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
