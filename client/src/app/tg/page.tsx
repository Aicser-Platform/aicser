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

function initData(): string | null {
  try {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('tgWebAppData');
    const fromSdk = (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData;
    return fromHash || fromSdk || null;
  } catch {
    return null;
  }
}

export default function TelegramEntry() {
  const t = useTranslations('shop');
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const data = initData();
    if (!data) {
      setProblem(t('tg_outside'));
      return;
    }
    fetchApi<{ access_token: string }>('/v1/telegram/login', { method: 'POST', body: JSON.stringify({ init_data: data }) })
      .then((r) => {
        if (r.access_token) setCeBearerToken(r.access_token);
        window.location.replace('/shop');
      })
      .catch((e) => setProblem(e instanceof Error ? e.message : t('tg_failed')));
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
