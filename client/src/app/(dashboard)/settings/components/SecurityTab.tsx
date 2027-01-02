import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { SecurityForm } from './forms/SecurityForm';
import { TwoFactorSetting } from './TwoFactorSetting';
import { PasskeysSetting } from './PasskeysSetting';
import { SignInMethodsSetting } from './SignInMethodsSetting';
import type { TabComponentProps } from '../page';
import type { SecurityFormValues } from '../types';
import { plainError } from '@/lib/ui/plainError';

type SecurityFields = Pick<SecurityFormValues, 'session_timeout' | 'login_notifications' | 'suspicious_activity_alerts'>;

export const SecurityTab: React.FC<TabComponentProps> = ({ onSetAction }) => {
  const t = useTranslations('settings');
  const { securitySettings, loading, updateSecuritySettings } = useSettingsStore();
  const [values, setValues] = useState<SecurityFields>({
    session_timeout: 60,
    login_notifications: true,
    suspicious_activity_alerts: true,
  });
  const ready = useRef(false);

  const submitRef = useRef<() => void>(() => {});
  submitRef.current = () => {
    void handleSubmit(values);
  };

  useEffect(() => {
    onSetAction?.(
      <AicserUi>
        <Button disabled={loading} onClick={() => submitRef.current()}>
          {loading ? <Spinner /> : null}
          {t('save_changes')}
        </Button>
      </AicserUi>,
    );
  }, [loading, onSetAction, t]);

  // Data fetching is now handled by the parent SettingsPage based on active tab

  useEffect(() => {
    if (securitySettings) {
      ready.current = true;
      setValues({
        session_timeout: securitySettings.session_timeout || 60,
        login_notifications: securitySettings.login_notifications !== false,
        suspicious_activity_alerts: securitySettings.suspicious_activity_alerts !== false,
      });
    }
  }, [securitySettings]);

  // Sent here because the organization requires two-step sign-in (utils/api.ts).
  const twoStepRequired = useSearchParams()?.get('two_step') === 'required';

  const handleSubmit = async (current: SecurityFields) => {
    if (!ready.current) return;
    try {
      await updateSecuritySettings(current as SecurityFormValues);
      notify.success(t('security_update_success'));
    } catch (error: unknown) {
      notify.error(plainError(error, t('security_update_failed')));
    }
  };

  return (
    <AicserUi>
      <Card className="max-w-xl">
        <CardContent className="flex flex-col gap-4">
          {twoStepRequired ? <Alert variant="warning" title={t('two_step_required_by_org')} /> : null}
          <SignInMethodsSetting />
          <TwoFactorSetting />
          <PasskeysSetting />
          <SecurityForm values={values} onChange={(patch) => setValues((current) => ({ ...current, ...patch }))} />
        </CardContent>
      </Card>
    </AicserUi>
  );
};
