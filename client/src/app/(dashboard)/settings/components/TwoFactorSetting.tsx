'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import QRCode from 'qrcode';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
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
import { fetchApi } from '@/utils/api';
import { friendlyError } from '@/utils/friendlyError';

type Status = { enabled: boolean; has_password: boolean; backup_codes_left: number };
type Enrollment = { secret: string; otpauth_uri: string };

function QrImage({ text }: { text: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(text, { width: 176, margin: 1, errorCorrectionLevel: 'M' }).then(
      (url) => {
        if (!cancelled) setSrc(url);
      },
      () => {
        if (!cancelled) setSrc('');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [text]);
  if (!src) return <Spinner />;
  return <img src={src} alt="" width={176} height={176} />;
}

function CodeInput({
  value,
  onChange,
  label,
  disabled,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  onSubmit?: () => void;
}) {
  return (
    <div className="flex justify-center">
      <Input
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        disabled={disabled}
        aria-label={label}
        className="w-40 text-center font-mono tracking-wider"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmit?.();
        }}
      />
    </div>
  );
}

/** Turn the authenticator step on or off for this account. */
export function TwoFactorSetting() {
  const t = useTranslations('settings');
  const [status, setStatus] = useState<Status | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'secret' | 'codes' | null>(null);

  const load = useCallback(() => {
    void fetchApi('/api/auth/2fa/status').then((s) => setStatus(s as Status)).catch(() => setStatus(null));
  }, []);
  useEffect(load, [load]);

  const copyText = (which: 'secret' | 'codes', text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(which);
      window.setTimeout(() => setCopied((current) => (current === which ? null : current)), 1500);
    }).catch(() => undefined);
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    setEntry('');
    try {
      setEnrollment((await fetchApi('/api/auth/2fa/enroll/start', { method: 'POST', body: '{}' })) as Enrollment);
    } catch (e) {
      notify.error(friendlyError(e, t('two_factor_failed')));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (entry.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = (await fetchApi('/api/auth/2fa/enroll/confirm', {
        method: 'POST',
        body: JSON.stringify({ code: entry }),
      })) as { backup_codes: string[] };
      setEnrollment(null);
      setBackupCodes(res.backup_codes);
      load();
    } catch {
      setError(t('two_factor_wrong_code'));
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    if (!entry || busy) return;
    setBusy(true);
    setError(null);
    try {
      await fetchApi('/api/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify(status?.has_password ? { password: entry } : { code: entry }),
      });
      setTurningOff(false);
      setEntry('');
      notify.success(t('two_factor_off_done'));
      load();
    } catch {
      setError(status?.has_password ? t('two_factor_wrong_password') : t('two_factor_wrong_code'));
    } finally {
      setBusy(false);
    }
  };

  if (!status) return null;

  return (
    <AicserUi>
      <div className="mb-6 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{t('security_two_factor_title')}</span>
            {status.enabled ? (
              <Badge className="border-green-600/30 bg-green-600/10 text-green-700">
                {t('two_factor_on')}
              </Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {status.enabled ? t('two_factor_backup_left', { n: status.backup_codes_left }) : t('security_two_factor_desc')}
          </p>
        </div>
        {status.enabled ? (
          <Button
            variant="outline"
            onClick={() => {
              setEntry('');
              setError(null);
              setTurningOff(true);
            }}
          >
            {t('two_factor_turn_off')}
          </Button>
        ) : (
          <Button variant="outline" disabled={busy && !enrollment} onClick={() => void start()}>
            {busy && !enrollment ? <Spinner /> : null}
            {t('two_factor_turn_on')}
          </Button>
        )}
      </div>

      <Dialog open={Boolean(enrollment)} onOpenChange={(open) => { if (!open) setEnrollment(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('two_factor_setup_title')}</DialogTitle>
            <DialogDescription>{t('two_factor_setup_desc')}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-center">
            {enrollment ? <QrImage text={enrollment.otpauth_uri} /> : null}
          </div>
          <div className="flex items-center justify-center gap-1 text-center text-sm text-muted-foreground">
            <span>
              {t('two_factor_manual')}{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{enrollment?.secret}</code>
            </span>
            {enrollment?.secret ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('copy_key')}
                onClick={() => copyText('secret', enrollment.secret)}
              >
                {copied === 'secret' ? <Check className="size-4" /> : <Copy className="size-4" />}
              </Button>
            ) : null}
          </div>
          {error ? <Alert variant="destructive" title={error} /> : null}
          <CodeInput
            value={entry}
            onChange={setEntry}
            label={t('two_factor_code')}
            disabled={busy}
            onSubmit={() => void confirm()}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setEnrollment(null)}>
              {t('cancel')}
            </Button>
            <Button disabled={entry.length !== 6 || busy} onClick={() => void confirm()}>
              {busy ? <Spinner /> : null}
              {t('two_factor_confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(backupCodes)}>
        <DialogContent
          showCloseButton={false}
          className="sm:max-w-md"
          onInteractOutside={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t('two_factor_codes_title')}</DialogTitle>
            <DialogDescription>{t('two_factor_codes_desc')}</DialogDescription>
          </DialogHeader>
          <div className="flex items-start justify-between gap-2">
            <div className="grid flex-1 grid-cols-2 gap-x-6 gap-4 font-mono text-sm">
              {(backupCodes ?? []).map((code, index) => (
                <span key={`${code}-${index}`}>{code}</span>
              ))}
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('copy_key')}
              onClick={() => copyText('codes', (backupCodes ?? []).join('\n'))}
            >
              {copied === 'codes' ? <Check className="size-4" /> : <Copy className="size-4" />}
            </Button>
          </div>
          <DialogFooter>
            <Button onClick={() => setBackupCodes(null)}>{t('two_factor_codes_saved')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={turningOff} onOpenChange={(open) => { if (!open) setTurningOff(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('two_factor_off_title')}</DialogTitle>
            <DialogDescription>
              {status.has_password ? t('two_factor_off_password') : t('two_factor_off_code')}
            </DialogDescription>
          </DialogHeader>
          {error ? <Alert variant="destructive" title={error} /> : null}
          {status.has_password ? (
            <Input
              type="password"
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
              autoComplete="current-password"
              aria-label={t('two_factor_off_title')}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void turnOff();
              }}
            />
          ) : (
            <CodeInput
              value={entry}
              onChange={setEntry}
              label={t('two_factor_code')}
              disabled={busy}
              onSubmit={() => void turnOff()}
            />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setTurningOff(false)}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" disabled={!entry || busy} onClick={() => void turnOff()}>
              {busy ? <Spinner /> : null}
              {t('two_factor_turn_off')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AicserUi>
  );
}
