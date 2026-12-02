import React from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Switch } from '@/components/aicser-ui/switch';
import { SecurityFormValues } from '../../types';

const TIMEOUTS = [
  [15, 'security_timeout_15m'],
  [30, 'security_timeout_30m'],
  [60, 'security_timeout_1h'],
  [120, 'security_timeout_2h'],
  [240, 'security_timeout_4h'],
  [480, 'security_timeout_8h'],
  [0, 'security_timeout_never'],
] as const;

interface SecurityFormProps {
  values: Pick<SecurityFormValues, 'session_timeout' | 'login_notifications' | 'suspicious_activity_alerts'>;
  onChange: (
    patch: Partial<Pick<SecurityFormValues, 'session_timeout' | 'login_notifications' | 'suspicious_activity_alerts'>>,
  ) => void;
  disabled?: boolean;
}

export const SecurityForm: React.FC<SecurityFormProps> = ({ values, onChange, disabled = false }) => {
  const t = useTranslations('settings');
  const known = TIMEOUTS.map(([minutes]) => minutes);
  return (
    <AicserUi>
    <div className="flex flex-col gap-5">
      <Field>
        <FieldLabel htmlFor="security-timeout">{t('security_session_timeout_title')}</FieldLabel>
        <FieldDescription>{t('security_session_timeout_desc')}</FieldDescription>
        <NativeSelect
          id="security-timeout"
          className="w-full max-w-xs"
          disabled={disabled}
          value={String(values.session_timeout)}
          onChange={(e) => onChange({ session_timeout: Number(e.target.value) })}
        >
          {known.includes(values.session_timeout as (typeof known)[number]) ? null : (
            <NativeSelectOption value={String(values.session_timeout)}>{String(values.session_timeout)}</NativeSelectOption>
          )}
          {TIMEOUTS.map(([minutes, key]) => (
            <NativeSelectOption key={minutes} value={String(minutes)}>
              {t(key)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>

      <p className="m-0 text-sm text-muted-foreground">{t('security_alerts_scope')}</p>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="security-login">{t('security_login_notifications_title')}</FieldLabel>
          <FieldDescription>{t('security_login_notifications_desc')}</FieldDescription>
        </FieldContent>
        <Switch
          id="security-login"
          checked={values.login_notifications}
          disabled={disabled}
          onCheckedChange={(login_notifications) => onChange({ login_notifications })}
        />
      </Field>

      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="security-suspicious">{t('security_suspicious_title')}</FieldLabel>
          <FieldDescription>{t('security_suspicious_desc')}</FieldDescription>
        </FieldContent>
        <Switch
          id="security-suspicious"
          checked={values.suspicious_activity_alerts}
          disabled={disabled}
          onCheckedChange={(suspicious_activity_alerts) => onChange({ suspicious_activity_alerts })}
        />
      </Field>
    </div>
    </AicserUi>
  );
};
