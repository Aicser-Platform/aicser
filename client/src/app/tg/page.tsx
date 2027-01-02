'use client';

/**
 * /tg: where the Aicser bot's "Open my shop" button lands inside Telegram (a Mini App). Telegram signs who the person
 * is (initData, in the address after #); the server checks it (server: telegram/signup.py), signs them in, and the
 * shop opens. Outside Telegram there's nothing to check, so it says how to open it.
 */
import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { fetchApi } from '@/utils/api';
import { setCeBearerToken } from '@/auth/ce/bearerToken';
import { getInitData, waitForTelegramSdk } from '@/components/storefront/storefrontLib';
import { plainError } from '@/lib/ui/plainError';

export default function TelegramEntry() {
  const t = useTranslations('shop');
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      // The SDK (app/tg/layout.tsx) loads after the page: wait briefly for it when the address has no #tgWebAppData.
      const data = getInitData() || ((await waitForTelegramSdk()) && getInitData());
      if (!active) return;
      if (!data) {
        setProblem(t('tg_outside'));
        return;
      }
      await fetchApi<{ access_token?: string; link_needed?: boolean; ticket?: string }>('/v1/telegram/login', {
        method: 'POST',
        body: JSON.stringify({ init_data: data }),
      })
        .then((r) => {
          if (r.link_needed && r.ticket) {
            window.location.replace(`/telegram-link?${new URLSearchParams({ ticket: r.ticket, next: '/shop' }).toString()}`);
            return;
          }
          if (r.access_token) setCeBearerToken(r.access_token);
          window.location.replace('/shop');
        })
        .catch((e) => setProblem(plainError(e, t('tg_failed'))));
    })();
    return () => {
      active = false;
    };
  }, [t]);

  return (
    <AicserUi>
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center">
        {problem ? <p role="alert" className="m-0 max-w-sm text-sm text-muted-foreground">{problem}</p>
          : <><Spinner /><p className="m-0 text-sm text-muted-foreground">{t('tg_opening')}</p></>}
      </main>
    </AicserUi>
  );
}
