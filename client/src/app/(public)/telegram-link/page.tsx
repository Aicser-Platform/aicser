'use client';

/**
 * A Telegram that isn't linked to an Aicser account yet (server: telegram/linking.py). The person links the account
 * they already have (sign in any way, then confirm), or makes one: with email or Google here, or with their Telegram
 * phone number in the bot. Nobody gets a second account by signing in with Telegram.
 */

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Separator } from '@/components/aicser-ui/separator';
import { Spinner } from '@/components/aicser-ui/spinner';
import { AuthPanel } from '@/components/auth/AuthPanel';
import { setCeBearerToken } from '@/auth/ce/bearerToken';
import { safeReturnPath } from '@/lib/returnTo';
import { plainError } from '@/lib/ui/plainError';
import { useAuthStore } from '@/stores/useAuthStore';
import { getDefaultAppPath } from '@/utils/appPaths';
import { fetchApi } from '@/utils/api';

export const dynamic = 'force-dynamic';

type Telegram = { username?: string | null; first_name?: string | null };
const POLL_MS = 2500;
const POLL_LIMIT_MS = 15 * 60 * 1000;

function TelegramLink() {
  const t = useTranslations('telegramLink');
  const params = useSearchParams();
  const ticket = params?.get('ticket') ?? '';
  const next = safeReturnPath(params?.get('next')) ?? getDefaultAppPath();
  const { isAuthenticated, authLoading, user, logout } = useAuthStore();
  const [telegram, setTelegram] = useState<Telegram | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<'idle' | 'phone' | 'connected' | 'pending'>('idle');
  const [botLink, setBotLink] = useState<string | null>(null);
  const polling = useRef<number | null>(null);

  useEffect(() => {
    if (!ticket) {
      setProblem(t('failed'));
      return;
    }
    fetchApi<{ telegram: Telegram }>('/v1/telegram/link-ticket', { method: 'POST', body: JSON.stringify({ ticket }) })
      .then((r) => setTelegram(r.telegram))
      .catch((e) => setProblem(plainError(e, t('failed'))));
  }, [ticket, t]);

  useEffect(
    () => () => {
      if (polling.current) window.clearInterval(polling.current);
    },
    []
  );

  const name = telegram?.username ? `@${telegram.username}` : (telegram?.first_name ?? 'Telegram');

  const link = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await fetchApi<{ state: 'connected' | 'pending' }>('/v1/telegram/link', {
        method: 'POST',
        body: JSON.stringify({ ticket }),
      });
      setState(r.state);
    } catch (e) {
      setProblem(plainError(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  const stopPolling = useCallback(() => {
    if (polling.current) window.clearInterval(polling.current);
    polling.current = null;
  }, []);

  const withPhone = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { code, bot_link } = await fetchApi<{ code: string; bot_link: string }>('/v1/telegram/phone-signup', {
        method: 'POST',
        body: JSON.stringify({ ticket }),
      });
      setBotLink(bot_link);
      setState('phone');
      window.open(bot_link, '_blank', 'noopener');
      const started = Date.now();
      polling.current = window.setInterval(() => {
        if (Date.now() - started > POLL_LIMIT_MS) {
          stopPolling();
          setState('idle');
          setProblem(t('failed'));
          return;
        }
        void fetchApi<{ state: string; access_token?: string }>('/v1/telegram/phone-signup/status', {
          method: 'POST',
          body: JSON.stringify({ code }),
        })
          .then((r) => {
            if (r.state !== 'done') return;
            stopPolling();
            if (r.access_token) setCeBearerToken(r.access_token);
            window.location.assign(next);
          })
          .catch((e) => {
            stopPolling();
            setState('idle');
            setProblem(plainError(e, t('failed')));
          });
      }, POLL_MS);
    } catch (e) {
      setProblem(plainError(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  if (problem && !telegram) {
    return (
      <div className="flex flex-col gap-3">
        <Alert variant="warning" title={problem} />
        <Button variant="outline" onClick={() => window.location.assign('/login')}>
          {t('back_to_sign_in')}
        </Button>
      </div>
    );
  }
  if (!telegram || authLoading) return <Spinner />;

  if (state === 'connected' || state === 'pending') {
    return (
      <div className="flex flex-col gap-3 text-center">
        <h1 className="text-lg font-semibold">{t('linked_title')}</h1>
        <p className="text-muted-foreground text-sm">{state === 'pending' ? t('pending') : t('linked_lead')}</p>
        <Button onClick={() => window.location.assign(next)}>{t('continue')}</Button>
      </div>
    );
  }

  if (state === 'phone') {
    return (
      <div className="flex flex-col gap-3 text-center">
        <Spinner />
        <p className="text-sm">{t('phone_waiting')}</p>
        {botLink ? (
          <Button variant="outline" onClick={() => window.open(botLink, '_blank', 'noopener')}>
            {t('open_telegram')}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          onClick={() => {
            stopPolling();
            setState('idle');
          }}
        >
          {t('cancel')}
        </Button>
      </div>
    );
  }

  if (isAuthenticated) {
    return (
      <div className="flex flex-col gap-4 text-center">
        <h1 className="text-lg font-semibold">{t('confirm_title', { name })}</h1>
        <p className="text-muted-foreground text-sm">{t('confirm_lead', { account: user?.email || user?.username || '' })}</p>
        {problem ? <Alert variant="destructive">{problem}</Alert> : null}
        <Button size="lg" disabled={busy} onClick={() => void link()}>
          {busy ? <Spinner /> : null}
          {t('confirm')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void logout()}>
          {t('another_account')}
        </Button>
      </div>
    );
  }

  const here = `/telegram-link?${params?.toString() ?? ''}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 text-center">
        <h1 className="text-lg font-semibold">{t('title', { name })}</h1>
        <p className="text-muted-foreground text-sm">{t('lead')}</p>
      </div>
      {problem ? <Alert variant="destructive">{problem}</Alert> : null}
      <AuthPanel variant="modal" next={here} hideTelegram />
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Separator className="flex-1" />
        <span>{t('or')}</span>
        <Separator className="flex-1" />
      </div>
      <Button variant="outline" size="lg" disabled={busy} onClick={() => void withPhone()}>
        {busy ? <Spinner /> : null}
        {t('phone_button')}
      </Button>
    </div>
  );
}

export default function TelegramLinkPage() {
  return (
    <AicserUi>
      <div className="flex min-h-[70vh] items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col gap-4 py-6">
            <Suspense fallback={<Spinner />}>
              <TelegramLink />
            </Suspense>
          </CardContent>
        </Card>
      </div>
    </AicserUi>
  );
}
