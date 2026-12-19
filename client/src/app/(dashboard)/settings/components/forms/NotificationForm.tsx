import React from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Switch } from '@/components/aicser-ui/switch';
import { NotificationFormValues } from '../../types';
import { isEnterpriseEdition } from '@/utils/appPaths';

interface NotificationFormProps {
  values: NotificationFormValues;
  onChange: (patch: Partial<NotificationFormValues>) => void;
  disabled?: boolean;
}

export const NotificationForm: React.FC<NotificationFormProps> = ({ values, onChange, disabled = false }) => {
  const t = useTranslations('settings');
  // One row per setting: what it is on the left, its switch on the right (same as Alerts on this device).
  // Header bell first: that is the control people look for when "notifications don't work".
  const rows = [
    ['push_notifications', 'notif_push_title', 'notif_push_desc_short'],
    ['email_notifications', 'notif_email_title', 'notif_email_desc_short'],
    ['daily_digest', 'notif_digest_title', 'notif_digest_desc_short'],
  ] as const;
  // The header bell only exists in Enterprise.
  const visible = rows.filter(([name]) => isEnterpriseEdition() || name !== 'push_notifications');

  return (
    <AicserUi>
    <div className="flex flex-col">
      {visible.map(([name, title, desc]) => (
        <Field key={name} orientation="horizontal" className="border-b border-border py-3">
          <FieldContent>
            <FieldLabel htmlFor={`notif-${name}`}>{t(title)}</FieldLabel>
            <FieldDescription>{t(desc)}</FieldDescription>
          </FieldContent>
          <Switch
            id={`notif-${name}`}
            aria-label={t(title)}
            checked={Boolean(values[name])}
            disabled={disabled}
            onCheckedChange={(checked) => onChange({ [name]: checked })}
          />
        </Field>
      ))}
    </div>
    </AicserUi>
  );
};
