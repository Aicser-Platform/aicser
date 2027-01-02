import { PushToggle } from '@/components/notifications/PushToggle';
import { ChatAppsReach } from '@/components/notifications/ChatAppsReach';
import { QuietHours } from '@/components/notifications/QuietHours';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { NotificationForm } from './forms/NotificationForm';
import type { TabComponentProps } from '../page';
import type { NotificationFormValues } from '../types';
import { plainError } from '@/lib/ui/plainError';

export const NotificationsTab: React.FC<TabComponentProps> = ({ onSetAction }) => {
  const t = useTranslations('settings');
  const { notificationSettings, loading, updateNotificationSettings } = useSettingsStore();
  const [values, setValues] = useState<NotificationFormValues>({
    email_notifications: true,
    push_notifications: true,
    daily_digest: false,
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

  useEffect(() => {
    if (notificationSettings) {
      ready.current = true;
      setValues({
        email_notifications: notificationSettings.email_notifications !== false,
        push_notifications: notificationSettings.push_notifications !== false,
        daily_digest: notificationSettings.daily_digest === true,
      });
    }
  }, [notificationSettings]);

  const handleSubmit = async (current: NotificationFormValues) => {
    if (!ready.current) return;
    try {
      await updateNotificationSettings(current);
      window.dispatchEvent(new CustomEvent('aicser-notifications-change', { detail: current.push_notifications }));
      notify.success(t('notifications_update_success'));
    } catch (error: unknown) {
      notify.error(plainError(error, t('notifications_update_failed')));
    }
  };

  return (
    <AicserUi>
      <div className="flex max-w-xl flex-col gap-4">
        <p className="m-0 text-sm text-muted-foreground">{t('notifications_home_intro')}</p>
        <Card>
          <CardContent className="flex flex-col gap-1">
            <span className="pt-1 text-sm font-medium">{t('notif_section_channels')}</span>
            <p className="m-0 mb-1 text-xs text-muted-foreground">{t('notif_section_channels_desc')}</p>
            <NotificationForm
              values={values}
              onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
            />
            <PushToggle />
            <ChatAppsReach />
          </CardContent>
        </Card>
        <QuietHours />
        <p className="m-0 text-xs text-muted-foreground">{t('notifications_security_pointer')}</p>
      </div>
    </AicserUi>
  );
};
