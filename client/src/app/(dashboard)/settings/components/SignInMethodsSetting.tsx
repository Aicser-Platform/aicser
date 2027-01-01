'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { plainError } from '@/lib/ui/plainError';
import {
  MERGE_PATH,
  type Way,
  type WaysIn,
  isLastWay,
  startMerge,
  unlinkAccount,
  unlinkTelegram,
  waysIn,
} from '@/lib/auth/accountLinks';

/** The ways into this account: its own sign-in, accounts brought into it, Telegram. Nothing that is the last way in
 * can be removed; passkeys are managed just below. */
export function SignInMethodsSetting() {
  const t = useTranslations('settings');
  const [info, setInfo] = useState<WaysIn | null>(null);
  const [removing, setRemoving] = useState<Way | null>(null);
  const [merging, setMerging] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void waysIn().then(setInfo).catch(() => setInfo(null));
  }, []);
  useEffect(() => load(), [load]);

  const kindLabel = (way: Way): string => {
    const kind = way.kind === 'linked' ? (way.method ?? 'password') : way.kind;
    if (kind === 'password') return t('ways_password');
    if (kind === 'email_or_google') return t('ways_email_or_google');
    if (kind === 'organization') return t('ways_organization');
    return t('ways_telegram');
  };

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      if (removing.kind === 'telegram') await unlinkTelegram();
      else if (removing.id) await unlinkAccount(removing.id);
      notify.success(t('ways_unlinked'));
      setRemoving(null);
      load();
    } catch (e) {
      notify.error(isLastWay(e) ? t('ways_last') : plainError(e, t('ways_failed')));
    } finally {
      setBusy(false);
    }
  };

  const merge = async () => {
    setBusy(true);
    try {
      const ticket = await startMerge();
      window.location.assign(`${MERGE_PATH}?ticket=${encodeURIComponent(ticket)}`);
    } catch (e) {
      notify.error(plainError(e, t('ways_failed')));
      setBusy(false);
    }
  };

  if (info === null) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">{t('ways_title')}</span>
          <span className="text-muted-foreground text-sm">
            {info.count <= 1 ? t('ways_only_one') : t('ways_desc')}
          </span>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => setMerging(true)}>
          <UserPlus />
          {t('ways_bring_in')}
        </Button>
      </div>
      {info.ways.length ? (
        <ul className="flex flex-col divide-y rounded-md border">
          {info.ways.map((way) => (
            <li key={way.id ?? way.kind} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="flex min-w-0 flex-col">
                <span className="flex items-center gap-2 text-sm">
                  {kindLabel(way)}
                  {way.kind === 'linked' ? <Badge variant="secondary">{t('ways_linked')}</Badge> : null}
                  {way.waiting ? <Badge variant="secondary">{t('ways_waiting')}</Badge> : null}
                </span>
                {way.label ? <span className="text-muted-foreground truncate text-xs">{way.label}</span> : null}
              </div>
              {way.removable ? (
                <Button variant="ghost" size="sm" onClick={() => setRemoving(way)}>
                  {t('ways_unlink')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <Dialog open={Boolean(removing)} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('ways_unlink_title', { name: removing ? removing.label || kindLabel(removing) : '' })}</DialogTitle>
            <DialogDescription>
              {removing?.kind === 'telegram' ? t('ways_unlink_telegram_desc') : t('ways_unlink_account_desc')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
              {busy ? <Spinner /> : null}
              {t('ways_unlink')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={merging} onOpenChange={(open) => { if (!open && !busy) setMerging(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('ways_bring_in_title')}</DialogTitle>
            <DialogDescription>{t('ways_bring_in_desc')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setMerging(false)}>
              {t('cancel')}
            </Button>
            <Button disabled={busy} onClick={() => void merge()}>
              {busy ? <Spinner /> : null}
              {t('ways_continue')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
