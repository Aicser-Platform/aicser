'use client';

/**
 * Signing in to the Aicser desktop app through the browser. The app opens this page with a PKCE challenge and its own
 * loopback address; the person signs in here as on the web (human check, passkey, two-step sign-in), then chooses to
 * continue, and the browser goes back to the app with a one-time code only that app can redeem.
 */

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Spinner } from '@/components/aicser-ui/spinner';
import { AuthPanel } from '@/components/auth/AuthPanel';
import { plainError } from '@/lib/ui/plainError';
import { useAuthStore } from '@/stores/useAuthStore';
import { fetchApi } from '@/utils/api';
import { desktopRequest } from '@/lib/auth/desktopSignIn';

export const dynamic = 'force-dynamic';

function DesktopSignIn() {
  const t = useTranslations('desktopSignIn');
  const params = useSearchParams();
  const request = desktopRequest(params);
  const { isAuthenticated, authLoading, user, logout } = useAuthStore();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!request) {
    return <Alert variant="warning" title={t('bad_request')} />;
  }
  if (authLoading) return <Spinner />;
  if (!isAuthenticated) {
    const here = `/desktop-sign-in?${params?.toString() ?? ''}`;
    return (
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-center text-sm">{t('lead')}</p>
        <AuthPanel
          variant="modal"
          next={here}
          initialMode={params?.get('mode') === 'signup' ? 'signup' : undefined}
        />
      </div>
    );
  }
  if (done) {
    return (
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-lg font-semibold">{t('done_title')}</h1>
        <p className="text-muted-foreground text-sm">{t('done_lead')}</p>
      </div>
    );
  }

  const handOff = async () => {
    setBusy(true);
    setError(null);
    try {
      const { redirect } = (await fetchApi('/api/auth/desktop-handoff', {
        method: 'POST',
        body: JSON.stringify({ code_challenge: request.challenge, redirect_uri: request.redirect }),
      })) as { redirect: string };
      setDone(true);
      window.location.assign(redirect);
    } catch (e) {
      setError(plainError(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 text-center">
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      <p className="text-muted-foreground text-sm">{t('signed_in_as', { email: user?.email ?? '' })}</p>
      {error ? <Alert variant="destructive">{error}</Alert> : null}
      <Button size="lg" disabled={busy} onClick={() => void handOff()}>
        {busy ? <Spinner /> : null}
        {t('continue')}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={() => void logout()}>
        {t('another_account')}
      </Button>
    </div>
  );
}

export default function DesktopSignInPage() {
  return (
    <AicserUi>
      <div className="flex min-h-[70vh] items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col gap-4 py-6">
            <Suspense fallback={<Spinner />}>
              <DesktopSignIn />
            </Suspense>
          </CardContent>
        </Card>
      </div>
    </AicserUi>
  );
}
