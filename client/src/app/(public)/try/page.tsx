'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Separator } from '@/components/aicser-ui/separator';
import { Spinner } from '@/components/aicser-ui/spinner';
import { clearIntentionalLogout } from '@/auth/logoutBarrier';
import { clearCeBearerToken } from '@/auth/ce/bearerToken';
import { resetWorkspaceScope } from '@/utils/resetWorkspaceScope';

interface SandboxConfig {
  enabled: boolean;
  human_check_site_key: string | null;
  guest_days: number;
  verified_days: number;
}

interface Turnstile {
  render: (element: HTMLElement, options: { sitekey: string; callback: (token: string) => void }) => void;
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/sandbox/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || (typeof data?.detail === 'string' ? data.detail : ''));
  return data as T;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Try Aicser without an account: an address gets three days, no address gets one. */
export default function TryPage() {
  const t = useTranslations('sandbox');
  const [config, setConfig] = useState<SandboxConfig | null | undefined>(undefined);
  const [codeFor, setCodeFor] = useState<{ email: string; company?: string; phone?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [humanToken, setHumanToken] = useState('');
  const [accepted, setAccepted] = useState(false);
  const humanBox = useRef<HTMLDivElement>(null);
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [emailError, setEmailError] = useState('');
  const [codeError, setCodeError] = useState('');

  useEffect(() => {
    call<SandboxConfig>('config').then(setConfig).catch(() => setConfig(null));
  }, []);

  useEffect(() => {
    const siteKey = config?.human_check_site_key;
    if (!siteKey || !humanBox.current) return;
    const box = humanBox.current;
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    script.async = true;
    script.onload = () => (window as unknown as { turnstile: Turnstile }).turnstile.render(box, { sitekey: siteKey, callback: setHumanToken });
    document.head.appendChild(script);
  }, [config]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError((err as Error).message || t('failed'));
      setBusy(false);
    }
  };

  // The sandbox cookie is a fresh sign-in: drop what an earlier session left in this tab (the
  // sign-out flag, an old bearer, its workspace), as login does, or /chat sends the guest to /login.
  const open = () => {
    clearIntentionalLogout();
    clearCeBearerToken();
    resetWorkspaceScope();
    window.location.assign('/chat');
  };

  const start = (withEmail: boolean) => run(async () => {
    let address: string | undefined;
    if (withEmail) {
      const next = email.trim();
      if (!EMAIL.test(next)) {
        setEmailError(t('email_rule'));
        setBusy(false);
        return;
      }
      setEmailError('');
      address = next;
    }
    const next = await call<{ next: string }>('start', {
      email: address, company: company || undefined, phone: phone || undefined,
      accepted_terms: accepted, human_token: humanToken || undefined,
    });
    if (next.next === 'code') {
      setCodeFor({ email: address ?? '', company: company || undefined, phone: phone || undefined });
      setBusy(false);
    } else open();
  });

  const verify = (event: React.FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setCodeError(t('code_rule'));
      return;
    }
    setCodeError('');
    void run(async () => {
      await call('verify', { ...codeFor, code });
      open();
    });
  };

  if (config === undefined) {
    return (
      <AicserUi>
        <div className="flex justify-center" style={{ paddingTop: '20vh', paddingBottom: '20vh' }}><Spinner className="size-8" /></div>
      </AicserUi>
    );
  }
  const ready = accepted && (!config?.human_check_site_key || Boolean(humanToken));

  return (
    <AicserUi>
      <main className="mx-auto max-w-md px-4 py-16" style={{ maxWidth: 420, margin: '8vh auto' }}>
        <h2 className="mb-4 text-2xl font-semibold">{t('try_title')}</h2>
        {!config?.enabled ? (
          <Alert variant="info" title={t('unavailable')} />
        ) : codeFor ? (
          <form className="flex flex-col gap-4" onSubmit={verify}>
            <Field>
              <FieldLabel htmlFor="try-code">{t('code_label', { email: codeFor.email })}</FieldLabel>
              <Input
                id="try-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                value={code}
                aria-invalid={Boolean(codeError)}
                onChange={(e) => { setCode(e.target.value); setCodeError(''); }}
              />
              {codeError ? <FieldError>{codeError}</FieldError> : null}
            </Field>
            {error ? <Alert variant="destructive" title={error} /> : null}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? <Spinner /> : null}
              {t('verify')}
            </Button>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="try-email">{t('email')}</FieldLabel>
              <Input
                id="try-email"
                autoComplete="email"
                value={email}
                aria-invalid={Boolean(emailError)}
                onChange={(e) => { setEmail(e.target.value); setEmailError(''); }}
              />
              {emailError ? <FieldError>{emailError}</FieldError> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="try-company">{t('company_optional')}</FieldLabel>
              <Input id="try-company" autoComplete="organization" maxLength={120} value={company} onChange={(e) => setCompany(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="try-phone">{t('phone_optional')}</FieldLabel>
              <Input id="try-phone" autoComplete="tel" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={accepted} onCheckedChange={(checked) => setAccepted(checked === true)} />
              {t('terms')}
            </label>
            <div ref={humanBox} />
            {error ? <Alert variant="destructive" title={error} /> : null}
            <Button className="w-full" disabled={!ready || busy} onClick={() => start(true)}>
              {busy ? <Spinner /> : null}
              {t('start_with_email')}
            </Button>
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <Separator className="flex-1" />
              {t('or')}
              <Separator className="flex-1" />
            </div>
            <Button variant="outline" className="w-full" disabled={!ready || busy} onClick={() => start(false)}>
              {busy ? <Spinner /> : null}
              {t('start_as_guest', { days: config.guest_days })}
            </Button>
          </div>
        )}
      </main>
    </AicserUi>
  );
}
