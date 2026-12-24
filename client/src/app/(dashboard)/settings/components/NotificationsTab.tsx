import { PushToggle } from '@/components/notifications/PushToggle';
import { ChatAppsReach } from '@/components/notifications/ChatAppsReach';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { friendlyError } from '@/utils/friendlyError';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { notify } from '@/lib/ui/notify';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { NotificationForm } from './forms/NotificationForm';
import type { TabComponentProps } from '../page';
import type { NotificationFormValues } from '../types';

export const NotificationsTab: React.FC<TabComponentProps> = () => {
  const t = useTranslations('settings');
  const { notificationSettings, updateNotificationSettings } = useSettingsStore();
  const [values, setValues] = useState<NotificationFormValues>({
    email_notifications: true,
    push_notifications: true,
    daily_digest: false,
  });
  const ready = useRef(false);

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

  const save = async (patch: Partial<NotificationFormValues>) => {
    if (!ready.current) return;
    const previous = values;
    const current = { ...values, ...patch };
    setValues(current);
    try {
      await updateNotificationSettings(current);
      window.dispatchEvent(new CustomEvent('aicser-notifications-change', { detail: current.push_notifications }));
      notify.success(t('notifications_update_success'));
    } catch (error: unknown) {
      setValues(previous);
      notify.error(friendlyError(error, t('notifications_update_failed')));
    }
  };

  return (
    <AicserUi>
      <div className="flex max-w-xl flex-col gap-4">
        <p className="m-0 text-sm text-muted-foreground">{t(isEnterpriseEdition() ? 'notifications_home_intro' : 'notifications_home_intro_ce')}</p>
        <Card>
          <CardContent className="flex flex-col gap-1">
            <span className="pt-1 text-sm font-medium">{t('notif_section_channels')}</span>
            <p className="m-0 mb-1 text-xs text-muted-foreground">{t(isEnterpriseEdition() ? 'notif_section_channels_desc' : 'notif_section_channels_desc_ce')}</p>
            <NotificationForm
              values={values}
              onChange={(patch) => void save(patch)}
            />
            <PushToggle />
            <ChatAppsReach />
          </CardContent>
        </Card>
        <p className="m-0 text-xs text-muted-foreground">{t('notifications_security_pointer')}</p>
      </div>
    </AicserUi>
  );
};
