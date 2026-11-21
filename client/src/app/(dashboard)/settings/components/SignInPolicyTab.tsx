'use client';

/**
 * Settings › Team › Sign-in and sessions: the organization's sign-in rules, enforced on every request
 * (server: src/shared/security_policy.py). Requiring two-step sign-in is on every plan; session length,
 * idle sign-out and allowed networks come with Enterprise. An allowlist that leaves out the address you're
 * on is refused by the server, so nobody locks themselves out.
 */
import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, App, Button, Form, Input, InputNumber, Skeleton, Switch, Typography } from 'antd';
import { fetchApi } from '@/utils/api';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useHasFeature } from '@/components/app-shell/useNavItems';

const { Text } = Typography;

type Policy = { require_two_step?: boolean; session_hours?: number | null; idle_minutes?: number | null; ip_allowlist?: string[] };

export function SignInPolicyTab() {
  const t = useTranslations('settings.sign_in');
  const { message } = App.useApp();
  const orgId = useOrganizationStore((s) => s.currentOrganization?.id ?? null);
  const hasFeature = useHasFeature();
  const advanced = hasFeature('compliance');
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [yourIp, setYourIp] = useState<string>('');

  useEffect(() => {
    if (!orgId) return;
    fetchApi<{ policy: Policy; your_ip: string }>(`/organizations/${orgId}/security-policy`)
      .then((r) => {
        setYourIp(r.your_ip);
        form.setFieldsValue({ ...r.policy, ip_allowlist: (r.policy.ip_allowlist ?? []).join('\n') });
      })
      .catch((e) => message.error(e instanceof Error ? e.message : t('load_failed')))
      .finally(() => setLoading(false));
  }, [orgId, form, message, t]);

  const save = async () => {
    const v = form.getFieldsValue();
    setSaving(true);
    try {
      await fetchApi(`/organizations/${orgId}/security-policy`, {
        method: 'PUT',
        body: JSON.stringify({
          require_two_step: Boolean(v.require_two_step),
          session_hours: v.session_hours || null,
          idle_minutes: v.idle_minutes || null,
          ip_allowlist: String(v.ip_allowlist || '').split(/[\n,]+/).map((x: string) => x.trim()).filter(Boolean),
        }),
      });
      message.success(t('saved'));
    } catch (e) {
      message.error(e instanceof Error ? e.message : t('save_failed'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Skeleton active paragraph={{ rows: 5 }} />;
  return (
    <Form form={form} layout="vertical" style={{ maxWidth: 620 }} requiredMark={false}>
      <Form.Item name="require_two_step" label={t('two_step')} valuePropName="checked" extra={t('two_step_hint')}>
        <Switch />
      </Form.Item>
      {!advanced ? <Alert type="info" showIcon style={{ marginBottom: 16 }} message={t('enterprise_note')} /> : null}
      <Form.Item name="session_hours" label={t('session_hours')} extra={t('session_hours_hint')}>
        <InputNumber min={1} max={2160} disabled={!advanced} addonAfter={t('hours')} placeholder={t('no_limit')} style={{ width: 220 }} />
      </Form.Item>
      <Form.Item name="idle_minutes" label={t('idle_minutes')} extra={t('idle_minutes_hint')}>
        <InputNumber min={5} max={1440} disabled={!advanced} addonAfter={t('minutes')} placeholder={t('no_limit')} style={{ width: 220 }} />
      </Form.Item>
      <Form.Item name="ip_allowlist" label={t('ip_allowlist')}
        extra={<>{t('ip_allowlist_hint')} {yourIp ? <Text code>{t('your_ip', { ip: yourIp })}</Text> : null}</>}>
        <Input.TextArea rows={4} disabled={!advanced} placeholder={'203.0.113.0/24\n198.51.100.7'} />
      </Form.Item>
      <Button type="primary" loading={saving} onClick={() => void save()}>{t('save')}</Button>
    </Form>
  );
}

export default SignInPolicyTab;
