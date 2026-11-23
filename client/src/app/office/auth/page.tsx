'use client';

import React, { useEffect, useState } from 'react';
import Script from 'next/script';
import { useTranslations } from 'next-intl';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { fetchApi } from '@/utils/api';

declare const Office: any;

/** Opened by the Excel add-in as an Office dialog (a normal window, so sign-in works). Hands a
 *  working-day token back to the taskpane, then closes. */
export default function OfficeAuth() {
  const t = useTranslations('office');
  const [error, setError] = useState<string | null>(null);
  const [officeReady, setOfficeReady] = useState(false);

  useEffect(() => {
    if (!officeReady) return;
    fetchApi<{ token: string }>('/api/office/token', { method: 'POST' })
      .then(({ token }) => Office.context.ui.messageParent(JSON.stringify({ token })))
      .catch((e) => setError(String(e?.message || e)));
  }, [officeReady]);

  return (
    <AicserUi>
      <div className="grid min-h-screen place-items-center bg-background">
        <Script src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js" onLoad={() => Office.onReady(() => setOfficeReady(true))} />
        {error ? (
          <Empty title={t('sign_in_failed')} description={error} />
        ) : (
          <div className="flex h-20 w-[200px] flex-col items-center justify-center gap-2">
            <Spinner label={t('signing_in')} />
            <span className="text-sm text-muted-foreground">{t('signing_in')}</span>
          </div>
        )}
      </div>
    </AicserUi>
  );
}
