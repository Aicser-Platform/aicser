'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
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
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { plainError } from '@/lib/ui/plainError';
import {
  type Passkey,
  addPasskey,
  listPasskeys,
  passkeyCancelled,
  passkeysSupported,
  removePasskey,
  renamePasskey,
} from '@/lib/auth/passkeys';
import { isLastWay } from '@/lib/auth/accountLinks';

/** Passkeys on this account: add one from this device, rename or remove them. */
export function PasskeysSetting() {
  const t = useTranslations('settings');
  const format = useFormatter();
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Passkey | null>(null);
  const [renaming, setRenaming] = useState<Passkey | null>(null);
  const [name, setName] = useState('');

  const load = useCallback(() => {
    void listPasskeys().then(setPasskeys).catch(() => setPasskeys(null));
  }, []);
  useEffect(() => {
    setSupported(passkeysSupported());
    load();
  }, [load]);

  const add = async () => {
    setBusy(true);
    try {
      await addPasskey(deviceName());
      notify.success(t('passkeys_added'));
      load();
    } catch (e) {
      if (!passkeyCancelled(e)) notify.error(plainError(e, t('passkeys_failed')));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await removePasskey(removing.id);
      notify.success(t('passkeys_removed'));
      setRemoving(null);
      load();
    } catch (e) {
      notify.error(isLastWay(e) ? t('ways_last') : plainError(e, t('passkeys_failed')));
    } finally {
      setBusy(false);
    }
  };

  const rename = async () => {
    if (!renaming || !name.trim()) return;
    setBusy(true);
    try {
      await renamePasskey(renaming.id, name.trim());
      setRenaming(null);
      load();
    } catch (e) {
      notify.error(plainError(e, t('passkeys_failed')));
    } finally {
      setBusy(false);
    }
  };

  if (passkeys === null) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">{t('passkeys_title')}</span>
          <span className="text-muted-foreground text-sm">
            {supported ? t('passkeys_desc') : t('passkeys_unsupported')}
          </span>
        </div>
        {supported ? (
          <Button variant="outline" disabled={busy} onClick={() => void add()}>
            {busy && !removing && !renaming ? <Spinner /> : <KeyRound />}
            {t('passkeys_add')}
          </Button>
        ) : null}
      </div>
      {passkeys.length ? (
        <ul className="flex flex-col divide-y rounded-md border">
          {passkeys.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="flex min-w-0 flex-col">
                <span className="flex items-center gap-2 truncate text-sm">
                  {p.name}
                  {p.synced ? <Badge variant="secondary">{t('passkeys_synced')}</Badge> : null}
                </span>
                <span className="text-muted-foreground text-xs">
                  {p.last_used_at
                    ? t('passkeys_last_used', { date: format.dateTime(new Date(p.last_used_at), { dateStyle: 'medium' }) })
                    : t('passkeys_never_used')}
                </span>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setName(p.name);
                    setRenaming(p);
                  }}
                >
                  {t('passkeys_rename')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setRemoving(p)}>
                  {t('passkeys_remove')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <Dialog open={Boolean(removing)} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('passkeys_remove_title')}</DialogTitle>
            <DialogDescription>{t('passkeys_remove_desc')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
              {busy ? <Spinner /> : null}
              {t('passkeys_remove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(renaming)} onOpenChange={(open) => { if (!open) setRenaming(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('passkeys_rename')}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void rename();
            }}
            className="flex flex-col gap-4"
          >
            <Input
              aria-label={t('passkeys_name')}
              value={name}
              maxLength={80}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                {t('passkeys_save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A name the person recognises, from this device. */
function deviceName(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const os = /iPhone|iPad/.test(ua)
    ? 'iPhone'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X/.test(ua)
        ? 'Mac'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return [os, browser].filter(Boolean).join(' · ') || 'Passkey';
}
