'use client';

/**
 * Bringing a second account into the one a person keeps (server: authentication/account_links.py). The keeper asked
 * for the ticket in Settings; here the person signs in with the other account, sees what moves, and confirms. Its
 * sign-in then opens the kept account.
 */

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Label } from '@/components/aicser-ui/label';
import { Spinner } from '@/components/aicser-ui/spinner';
import { AuthPanel } from '@/components/auth/AuthPanel';
import { type MergePreview, confirmMerge, previewMerge } from '@/lib/auth/accountLinks';
import { plainError } from '@/lib/ui/plainError';
import { useAuthStore } from '@/stores/useAuthStore';

export const dynamic = 'force-dynamic';

function AccountMerge() {
  const t = useTranslations('accountMerge');
  const params = useSearchParams();
  const ticket = params?.get('ticket') ?? '';
  const { isAuthenticated, authLoading, logout } = useAuthStore();
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const look = useCallback(() => {
    setProblem(null);
    previewMerge(ticket)
      .then(setPreview)
      .catch((e) => setProblem(plainError(e, t('failed'))));
  }, [ticket, t]);

  useEffect(() => {
    if (!ticket) setProblem(t('failed'));
    else if (isAuthenticated && !done) look();
  }, [ticket, isAuthenticated, done, look, t]);

  const switchAccount = async () => {
    setPreview(null);
    await logout();
  };

  const confirm = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const out = await confirmMerge(ticket);
      setDone(out.keep);
      await logout();
    } catch (e) {
      setProblem(plainError(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  if (done !== null) {
    return (
      <div className="flex flex-col gap-3 text-center">
        <h1 className="text-lg font-semibold">{t('done_title')}</h1>
        <p className="text-muted-foreground text-sm">{t('done_lead', { account: done })}</p>
        <Button onClick={() => window.location.assign('/login')}>{t('sign_in')}</Button>
      </div>
    );
  }

  if (!ticket || (problem && !preview)) {
    return (
      <div className="flex flex-col gap-3">
        <Alert variant="warning" title={problem ?? t('failed')} />
        <Button variant="outline" onClick={() => window.location.assign('/settings?tab=security')}>
          {t('back')}
        </Button>
        {isAuthenticated ? (
          <Button variant="ghost" onClick={() => void switchAccount()}>
            {t('other_account')}
          </Button>
        ) : null}
      </div>
    );
  }
  if (authLoading) return <Spinner />;

  if (!isAuthenticated) {
    const here = `/account-merge?${params?.toString() ?? ''}`;
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1 text-center">
          <h1 className="text-lg font-semibold">{t('title')}</h1>
          <p className="text-muted-foreground text-sm">{t('lead')}</p>
        </div>
        <AuthPanel variant="modal" next={here} />
      </div>
    );
  }

  if (!preview) return <Spinner />;

  if (preview.same_account) {
    return (
      <div className="flex flex-col gap-4 text-center">
        <h1 className="text-lg font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground text-sm">{t('same_account')}</p>
        <Button size="lg" onClick={() => void switchAccount()}>
          {t('other_account')}
        </Button>
      </div>
    );
  }

  if (preview.sign_in_again) {
    return (
      <div className="flex flex-col gap-4 text-center">
        <h1 className="text-lg font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground text-sm">{t('sign_in_again', { account: preview.bring })}</p>
        <Button size="lg" onClick={() => void switchAccount()}>
          {t('sign_in')}
        </Button>
      </div>
    );
  }

  const moves = [
    preview.workspaces ? t('moves_workspaces', { count: preview.workspaces }) : null,
    preview.items ? t('moves_items', { count: preview.items }) : null,
    preview.passkeys ? t('moves_passkeys', { count: preview.passkeys }) : null,
    preview.telegram === 'moved' ? t('moves_telegram') : null,
  ].filter((line): line is string => Boolean(line));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 text-center">
        <h1 className="text-lg font-semibold">{t('confirm_title')}</h1>
        <p className="text-muted-foreground text-sm">{t('confirm_lead', { bring: preview.bring, keep: preview.keep })}</p>
      </div>
      {moves.length ? (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          {moves.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">{t('moves_nothing')}</p>
      )}
      {preview.telegram === 'released' ? <Alert variant="info" title={t('telegram_released')} /> : null}
      <p className="text-muted-foreground text-sm">{t('after', { bring: preview.bring })}</p>
      <div className="flex items-center gap-2">
        <Checkbox id="both-mine" checked={mine} onCheckedChange={(v) => setMine(v === true)} />
        <Label htmlFor="both-mine" className="text-sm">
          {t('both_mine')}
        </Label>
      </div>
      {problem ? <Alert variant="destructive">{problem}</Alert> : null}
      <Button size="lg" disabled={busy || !mine} onClick={() => void confirm()}>
        {busy ? <Spinner /> : null}
        {t('confirm')}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={() => window.location.assign('/settings?tab=security')}>
        {t('not_now')}
      </Button>
    </div>
  );
}

export default function AccountMergePage() {
  return (
    <AicserUi>
      <div className="flex min-h-[70vh] items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col gap-4 py-6">
            <Suspense fallback={<Spinner />}>
              <AccountMerge />
            </Suspense>
          </CardContent>
        </Card>
      </div>
    </AicserUi>
  );
}
