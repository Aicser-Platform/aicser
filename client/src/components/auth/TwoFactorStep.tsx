'use client';

import React, { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { clearPendingTwoFactor, verifyTwoFactor } from '@/auth/twoFactor';
import { plainError } from '@/lib/ui/plainError';

/** Sign-in's second step: the authenticator code, or a backup code. */
export function TwoFactorStep({ loginToken, onDone, onCancel }: { loginToken: string; onDone: () => void; onCancel: () => void }) {
  const t = useTranslations('auth');
  const [entry, setEntry] = useState('');
  const [entryError, setEntryError] = useState<string | null>(null);
  const [useBackup, setUseBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (value: string) => {
    const next = value.trim();
    if (!next) {
      setEntryError(t('two_factor_required'));
      return;
    }
    setBusy(true);
    setError(null);
    setEntryError(null);
    try {
      await verifyTwoFactor(loginToken, useBackup ? { backup_code: next } : { code: next });
      onDone();
    } catch (e) {
      const detail = plainError(e, '');
      // An expired or used-up attempt can't be retried here.
      if (/expired|too many/i.test(detail)) {
        clearPendingTwoFactor();
        onCancel();
      }
      setEntry('');
      setError(/expired|too many/i.test(detail) ? t('two_factor_expired') : t('two_factor_wrong'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AicserUi>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(entry);
        }}
      >
        <h2 className="m-0 text-lg font-semibold">{t('two_factor_title')}</h2>
        <p className="m-0 text-sm text-muted-foreground">
          {useBackup ? t('two_factor_backup_desc') : t('two_factor_desc')}
        </p>
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        <Field>
          <FieldLabel className="sr-only" htmlFor="two-factor-entry">
            {useBackup ? t('two_factor_backup_label') : t('two_factor_code_label')}
          </FieldLabel>
          <Input
            id="two-factor-entry"
            autoFocus
            autoComplete={useBackup ? 'off' : 'one-time-code'}
            inputMode={useBackup ? 'text' : 'numeric'}
            maxLength={useBackup ? undefined : 6}
            aria-label={useBackup ? t('two_factor_backup_label') : t('two_factor_code_label')}
            aria-invalid={entryError ? true : undefined}
            value={entry}
            onChange={(e) => {
              const next = useBackup ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6);
              setEntry(next);
              if (entryError) setEntryError(null);
            }}
          />
          {entryError ? <FieldError>{entryError}</FieldError> : null}
        </Field>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? <Spinner /> : null}
          {t('two_factor_verify')}
        </Button>
        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="link"
            className="px-0"
            onClick={() => {
              setUseBackup((v) => !v);
              setError(null);
              setEntry('');
              setEntryError(null);
            }}
          >
            {useBackup ? t('two_factor_use_app') : t('two_factor_use_backup')}
          </Button>
          <Button
            type="button"
            variant="link"
            className="px-0"
            onClick={() => {
              clearPendingTwoFactor();
              onCancel();
            }}
          >
            {t('two_factor_back')}
          </Button>
        </div>
      </form>
    </AicserUi>
  );
}
