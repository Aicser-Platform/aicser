'use client';

import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { RadioGroup, RadioGroupItem } from '@/components/aicser-ui/radio-group';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { notify } from '@/lib/ui/notify';
import { fetchApi, fetchApiBlob } from '@/utils/api';
import { UiText } from '@/lib/i18n/uiText';

type Compliance = {
  audit_retention_days: number | null;
  chat_retention_days?: number | null;
  legal_hold: boolean;
  siem: { url?: string | null; format: 'json' | 'splunk_hec'; connected: boolean; last_sent_at?: string | null; last_error?: string | null };
};

type Keep = 'forever' | 'days';
type SiemFormat = 'json' | 'splunk_hec';

type FormState = {
  keep: Keep;
  audit_retention_days: number | null;
  chat_keep: Keep;
  chat_retention_days: number | null;
  legal_hold: boolean;
  siem_url: string;
  siem_format: SiemFormat;
  siem_token: string;
};

const INITIAL: FormState = {
  keep: 'forever',
  audit_retention_days: 365,
  chat_keep: 'forever',
  chat_retention_days: 365,
  legal_hold: false,
  siem_url: '',
  siem_format: 'json',
  siem_token: '',
};

/** Audit log › Compliance: stream events to a SIEM, how long the log is kept, and legal hold. */
export function ComplianceSettingsModal(props: { open: boolean; organizationId?: string; onClose: () => void }) {
  if (!props.open) return null;
  return <ComplianceSettingsModalInner {...props} />;
}

function ComplianceSettingsModalInner({ open, organizationId, onClose }: { open: boolean; organizationId?: string; onClose: () => void }) {
  const t = useTranslations('settings.audit');
  const message = notify;
  const [form, setForm] = useState<FormState>(INITIAL);
  const [state, setState] = useState<Compliance | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  /** Recompute the log's daily seals (server: platform/audit_seal.py). */
  // The audit evidence pack for the last 90 days: access, reviews, settings, integrity, security events, changes.
  const [exporting, setExporting] = useState(false);
  const downloadEvidence = async () => {
    if (!organizationId) return;
    setExporting(true);
    try {
      const { blob, filename } = await fetchApiBlob(`platform/compliance/evidence-pack?organization_id=${encodeURIComponent(organizationId)}&days=90`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'evidence.zip';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
    setExporting(false);
  };
  const checkIntegrity = async () => {
    if (!organizationId) return;
    setChecking(true);
    try {
      const out = await fetchApi<{ ok: boolean; days: number; first: string | null; last: string | null; problems: { day: string }[] }>(
        `platform/audit/integrity?organization_id=${encodeURIComponent(organizationId)}`,
      );
      if (!out.ok) message.error(t('integrity_changed', { days: out.problems.map((p) => p.day).slice(0, 5).join(', ') }));
      else if (!out.days) message.info(t('integrity_none'));
      else message.success(t('integrity_ok', { first: out.first ?? '', last: out.last ?? '' }));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('load_error'));
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (!open || !organizationId) return;
    fetchApi<Compliance>(`platform/compliance?organization_id=${encodeURIComponent(organizationId)}`)
      .then((c) => {
        setState(c);
        setForm({
          keep: c.audit_retention_days ? 'days' : 'forever',
          audit_retention_days: c.audit_retention_days ?? 365,
          chat_keep: c.chat_retention_days ? 'days' : 'forever',
          chat_retention_days: c.chat_retention_days ?? 365,
          legal_hold: c.legal_hold,
          siem_url: c.siem.url ?? '',
          siem_format: c.siem.format,
          siem_token: '',
        });
      })
      .catch((e) => message.error(e instanceof Error ? e.message : t('load_error')));
  }, [open, organizationId, message, t]);

  const save = async () => {
    setSaving(true);
    try {
      setState(await fetchApi<Compliance>(`platform/compliance?organization_id=${encodeURIComponent(String(organizationId))}`, {
        method: 'PUT',
        body: JSON.stringify({
          audit_retention_days: form.keep === 'days' ? form.audit_retention_days : null,
          chat_retention_days: form.chat_keep === 'days' ? form.chat_retention_days : null,
          legal_hold: form.legal_hold,
          siem: { url: form.siem_url || null, format: form.siem_format, token: form.siem_token || null },
        }),
      }));
      message.success(t('compliance_saved'));
      onClose();
    } catch (e) {
      message.error(e instanceof Error ? e.message : t('load_error'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AicserUi>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) {
            setState(null);
            setForm(INITIAL);
            onClose();
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('compliance_title')}</DialogTitle>
            <DialogDescription className="sr-only">{t('compliance_title')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel>{t('retention_label')}</FieldLabel>
              <RadioGroup
                value={form.keep}
                onValueChange={(v) => setForm((f) => ({ ...f, keep: v === 'days' ? 'days' : 'forever' }))}
                className="flex flex-row gap-4"
              >
                <RadioGroupItem value="forever">{t('retention_forever')}</RadioGroupItem>
                <RadioGroupItem value="days">{t('retention_days')}</RadioGroupItem>
              </RadioGroup>
            </Field>
            {form.keep === 'days' ? (
              <Field>
                <NumberInput
                  aria-label={t('retention_label')}
                  value={form.audit_retention_days}
                  min={365}
                  max={3650}
                  suffix={t('days')}
                  className="w-52"
                  onChange={(n) => setForm((f) => ({ ...f, audit_retention_days: n }))}
                />
                <FieldDescription>{t('retention_min')}</FieldDescription>
              </Field>
            ) : null}
            {/* Conversations in Ask and the Agent: deleted after this long (charts saved from them stay). */}
            <Field>
              <FieldLabel>{t('chat_retention_label')}</FieldLabel>
              <RadioGroup
                value={form.chat_keep}
                onValueChange={(v) => setForm((f) => ({ ...f, chat_keep: v === 'days' ? 'days' : 'forever' }))}
                className="flex flex-row gap-4"
              >
                <RadioGroupItem value="forever">{t('retention_forever')}</RadioGroupItem>
                <RadioGroupItem value="days">{t('retention_days')}</RadioGroupItem>
              </RadioGroup>
              <FieldDescription>{t('chat_retention_hint')}</FieldDescription>
            </Field>
            {form.chat_keep === 'days' ? (
              <Field>
                <NumberInput
                  aria-label={t('chat_retention_label')}
                  value={form.chat_retention_days}
                  min={30}
                  max={3650}
                  suffix={t('days')}
                  className="w-52"
                  onChange={(n) => setForm((f) => ({ ...f, chat_retention_days: n }))}
                />
              </Field>
            ) : null}
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="compliance-hold">{t('legal_hold')}</FieldLabel>
                <FieldDescription>{t('legal_hold_hint')}</FieldDescription>
              </FieldContent>
              <Switch
                id="compliance-hold"
                checked={form.legal_hold}
                onCheckedChange={(checked) => setForm((f) => ({ ...f, legal_hold: checked }))}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="siem-url">{t('siem_url')}</FieldLabel>
              <Input
                id="siem-url"
                placeholder="https://http-inputs.example.splunkcloud.com/services/collector"
                value={form.siem_url}
                onChange={(e) => setForm((f) => ({ ...f, siem_url: e.target.value }))}
              />
              <FieldDescription>{t('siem_hint')}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="siem-format">{t('siem_format')}</FieldLabel>
              <NativeSelect
                id="siem-format"
                className="w-full"
                value={form.siem_format}
                onChange={(e) => setForm((f) => ({ ...f, siem_format: e.target.value === 'splunk_hec' ? 'splunk_hec' : 'json' }))}
              >
                <NativeSelectOption value="json">JSON</NativeSelectOption>
                <NativeSelectOption value="splunk_hec"><UiText s="Splunk HEC" /></NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="siem-token">{t('siem_token')}</FieldLabel>
              <Input
                id="siem-token"
                type="password"
                autoComplete="off"
                value={form.siem_token}
                onChange={(e) => setForm((f) => ({ ...f, siem_token: e.target.value }))}
              />
              {state?.siem.connected ? <FieldDescription>{t('siem_token_keep')}</FieldDescription> : null}
            </Field>
            {state?.siem.connected ? (
              state.siem.last_error ? (
                <p className="m-0 text-sm text-destructive">{t('siem_error', { error: state.siem.last_error })}</p>
              ) : state.siem.last_sent_at ? (
                <p className="m-0 text-sm text-muted-foreground">{t('siem_last_sent', { when: new Date(state.siem.last_sent_at).toLocaleString() })}</p>
              ) : null
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={exporting} onClick={() => void downloadEvidence()} title={t('evidence_hint')}>
              {t('evidence_download')}
            </Button>
            <Button variant="outline" disabled={checking} onClick={() => void checkIntegrity()} title={t('integrity_hint')}>
              {checking ? <Spinner /> : null}
              {t('integrity_check')}
            </Button>
            <Button disabled={saving} onClick={() => void save()}>
              {saving ? <Spinner /> : null}
              {t('compliance_save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AicserUi>
  );
}
