'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';

/** Notification settings live in the main Settings page. Redirect to the Notifications tab. */
export default function NotificationsSettingsRedirect() {
  const router = useRouter();
  const t = useTranslations('settings');
  useEffect(() => {
    router.replace('/settings?tab=notifications');
  }, [router]);
  return (
    <AicserUi>
      <div className="flex min-h-[200px] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner label={t('tab_notifications')} />
        {t('tab_notifications')}
      </div>
    </AicserUi>
  );
}
