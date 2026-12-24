'use client';

/**
 * Settings › Team › Sign-in and sessions: the organization's sign-in rules, enforced on every request
 * (server: src/shared/security_policy.py). Requiring two-step sign-in is on every plan; session length,
 * idle sign-out and allowed networks come with Enterprise. An allowlist that leaves out the address you're
 * on is refused by the server, so nobody locks themselves out. Built on Aicser UI (self-scoped).
 */
import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Switch } from '@/components/aicser-ui/switch';
import { Textarea } from '@/components/aicser-ui/textarea';
import { fetchApi } from '@/utils/api';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useHasFeature } from '@/components/app-shell/useNavItems';
import { friendlyError } from '@/utils/friendlyError';

type Policy = { require_two_step?: boolean; session_hours?: number | null; idle_minutes?: number | null; ip_allowlist?: string[] };

export function SignInPolicyTab() {
  const t = useTranslations('settings.sign_in');
  const orgId = useOrganizationStore((s) => s.currentOrganization?.id ?? null);
  const hasFeature = useHasFeature();
  const advanced = hasFeature('compliance');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [yourIp, setYourIp] = useState('');
  const [twoStep, setTwoStep] = useState(false);
  const [hours, setHours] = useState('');
  const [idle, setIdle] = useState('');
  const [nets, setNets] = useState('');

  useEffect(() => {
    if (!orgId) return;
    fetchApi<{ policy: Policy; your_ip: string }>(`/organizations/${orgId}/security-policy`)
      .then((r) => {
        setYourIp(r.your_ip);
        setTwoStep(Boolean(r.policy.require_two_step));
        setHours(r.policy.session_hours ? String(r.policy.session_hours) : '');
        setIdle(r.policy.idle_minutes ? String(r.policy.idle_minutes) : '');
        setNets((r.policy.ip_allowlist ?? []).join('\n'));
      })
      .catch((e) => toast.error(friendlyError(e, t('load_failed'))))
      .finally(() => setLoading(false));
  }, [orgId, t]);

  const save = async () => {
    setSaving(true);
    try {
      await fetchApi(`/organizations/${orgId}/security-policy`, {
        method: 'PUT',
        body: JSON.stringify({
          require_two_step: twoStep,
          session_hours: Number(hours) || null,
          idle_minutes: Number(idle) || null,
          ip_allowlist: nets.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean),
        }),
      });
      toast.success(t('saved'));
    } catch (e) {
      toast.error(friendlyError(e, t('save_failed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AicserUi>
      {loading ? (
        <div className="flex max-w-xl flex-col gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : (
        <form className="flex max-w-xl flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="sp-two-step">{t('two_step')}</FieldLabel>
              <FieldDescription>{t('two_step_hint')}</FieldDescription>
            </FieldContent>
            <Switch id="sp-two-step" checked={twoStep} onCheckedChange={setTwoStep} />
          </Field>
          {!advanced ? <Alert variant="info">{t('enterprise_note')}</Alert> : null}
          <Field>
            <FieldLabel htmlFor="sp-hours">{t('session_hours')}</FieldLabel>
            <div className="flex items-center gap-2">
              <Input id="sp-hours" type="number" min={1} max={2160} inputMode="numeric" className="w-40" disabled={!advanced}
                placeholder={t('no_limit')} value={hours} onChange={(e) => setHours(e.target.value)} />
              <span className="text-sm text-muted-foreground">{t('hours')}</span>
            </div>
            <FieldDescription>{t('session_hours_hint')}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="sp-idle">{t('idle_minutes')}</FieldLabel>
            <div className="flex items-center gap-2">
              <Input id="sp-idle" type="number" min={5} max={1440} inputMode="numeric" className="w-40" disabled={!advanced}
                placeholder={t('no_limit')} value={idle} onChange={(e) => setIdle(e.target.value)} />
              <span className="text-sm text-muted-foreground">{t('minutes')}</span>
            </div>
            <FieldDescription>{t('idle_minutes_hint')}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="sp-nets">{t('ip_allowlist')}</FieldLabel>
            <Textarea id="sp-nets" rows={4} disabled={!advanced} placeholder={'203.0.113.0/24\n198.51.100.7'} value={nets}
              onChange={(e) => setNets(e.target.value)} />
            <FieldDescription>
              {t('ip_allowlist_hint')}{' '}
              {yourIp ? <code className="rounded bg-muted px-1 py-0.5 text-xs">{t('your_ip', { ip: yourIp })}</code> : null}
            </FieldDescription>
          </Field>
          <div><Button type="submit" disabled={saving}>{t('save')}</Button></div>
        </form>
      )}
    </AicserUi>
  );
}

export default SignInPolicyTab;
