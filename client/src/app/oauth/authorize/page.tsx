'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { fetchApi } from '@/utils/api';

interface ConsentInfo {
  client_name: string;
  redirect_host: string;
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** An outside AI app asks to act as this person. Sign-in comes first; this page is the approval. */
export default function OAuthConsentPage() {
  const t = useTranslations('oauth_consent');
  const params = useMemo(
    () => (typeof window === 'undefined' ? {} : Object.fromEntries(new URLSearchParams(window.location.search))),
    [],
  );
  const [info, setInfo] = useState<ConsentInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchApi<ConsentInfo>('/api/mcp-oauth/consent-info', post({ params }))
      .then(setInfo)
      .catch((e) => setError(e instanceof Error && e.message ? e.message : t('failed')));
  }, [params, t]);

  const allow = async () => {
    setBusy(true);
    try {
      const { redirect_to: to } = await fetchApi<{ redirect_to: string }>('/api/mcp-oauth/approve', post({ params }));
      window.location.assign(to);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('failed'));
      setBusy(false);
    }
  };

  const cancel = () => {
    const redirect = (params as Record<string, string>).redirect_uri;
    if (!redirect || !info) return;
    const url = new URL(redirect);
    url.searchParams.set('error', 'access_denied');
    const state = (params as Record<string, string>).state;
    if (state) url.searchParams.set('state', state);
    window.location.assign(url.toString());
  };

  return (
    <AicserUi>
      <main className="mx-auto max-w-[460px] px-4 pt-[12vh]">
        {error ? <Alert variant="destructive" title={error} /> : !info ? (
          <Spinner className="mx-auto block size-6" />
        ) : (
          <Card>
            <CardContent>
              <h3 className="m-0 mb-2 text-xl font-semibold">{t('title', { name: info.client_name })}</h3>
              <p>{t('body')}</p>
              <p className="text-muted-foreground">{t('site', { host: info.redirect_host })} {t('unverified')}</p>
              <div className="flex gap-2">
                <Button disabled={busy} onClick={() => void allow()}>
                  {busy ? <Spinner /> : null}
                  {t('allow')}
                </Button>
                <Button variant="outline" onClick={cancel}>{t('cancel')}</Button>
              </div>
            </CardContent>
          </Card>
        )}
      </main>
    </AicserUi>
  );
}
