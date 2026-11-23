'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';

/**
 * General settings are now a tab on the main /settings page.
 * Redirect /settings/general → /settings?tab=general to avoid duplicates.
 */
export default function GeneralSettingsRedirect() {
  const router = useRouter();
  const t = useTranslations('settings');
  useEffect(() => {
    router.replace('/settings?tab=general');
  }, [router]);
  return (
    <AicserUi>
      <div className="flex min-h-[200px] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner label={t('loading')} />
        {t('loading')}
      </div>
    </AicserUi>
  );
}
