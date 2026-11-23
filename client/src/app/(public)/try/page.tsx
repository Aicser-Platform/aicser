'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Boxes, Cloud, HeartHandshake, Hotel, ShoppingBag, Stethoscope, type LucideIcon } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { clearIntentionalLogout } from '@/auth/logoutBarrier';
import { clearCeBearerToken } from '@/auth/ce/bearerToken';
import { resetWorkspaceScope } from '@/utils/resetWorkspaceScope';
import { openAuthModal } from '@/components/auth/AuthModal';

interface Business {
  key: string;
  label: string;
}

interface SandboxConfig {
  enabled: boolean;
  human_check_site_key: string | null;
  guest_days: number;
  verified_days: number;
  businesses?: Business[];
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
  if (!response.ok) {
    const error = new Error(data?.message || data?.detail?.message || (typeof data?.detail === 'string' ? data.detail : ''));
    (error as Error & { code?: string }).code = data?.detail?.code;
    throw error;
  }
  return data as T;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BUSINESS_KEY = 'aicser.try.business';

function rememberedBusiness(): string {
  try {
    return localStorage.getItem(BUSINESS_KEY) || 'ecommerce';
  } catch {
    return 'ecommerce';
  }
}

/** Where the visit came from (?from= or ?utm_source=, e.g. a shared link's badge), for the funnel. */
function visitSource(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get('from') || params.get('utm_source') || '').toLowerCase();
  return /^[a-z0-9_-]{1,40}$/.test(raw) ? raw : undefined;
}

// Labels and icons for the businesses the server offers (template.BUSINESSES); a new one shows its server label.
const KNOWN: Record<string, LucideIcon> = {
  ecommerce: ShoppingBag,
  hospitality: Hotel,
  retail_supply_chain: Boxes,
  saas: Cloud,
  healthcare: Stethoscope,
  ngo_impact: HeartHandshake,
};

/**
 * Try Aicser on data like yours, before any sign-up: pick a kind of business and start. Keeping the
 * workspace (the sign-up) is asked inside the app, when there is something worth keeping.
 */
export default function TryPage() {
  const t = useTranslations('sandbox');
  const [config, setConfig] = useState<SandboxConfig | null | undefined>(undefined);
  const [business, setBusinessState] = useState('ecommerce');
  // Sent here from /chat while signed out: open a trial straight away (or this browser's own one).
  const [auto, setAuto] = useState(false);
  const [errorCode, setErrorCode] = useState('');
  const autoStarted = useRef(false);
  const setBusiness = (key: string) => {
    setBusinessState(key);
    try {
      localStorage.setItem(BUSINESS_KEY, key);
    } catch {
      // only a convenience
    }
  };
  const [withEmail, setWithEmail] = useState(false);
  const [codeFor, setCodeFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [humanToken, setHumanToken] = useState('');
  const humanBox = useRef<HTMLDivElement>(null);
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState('');

  useEffect(() => {
    setBusinessState(rememberedBusiness());
    setAuto(new URLSearchParams(window.location.search).get('auto') === '1');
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
      setErrorCode((err as Error & { code?: string }).code || '');
      setAuto(false);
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

  const start = (event?: React.FormEvent) => {
    event?.preventDefault();
    const address = withEmail ? email.trim() : '';
    if (withEmail && !EMAIL.test(address)) {
      setFieldError(t('email_rule'));
      return;
    }
    setFieldError('');
    void run(async () => {
      // Starting is agreeing: the line under the button says what the workspace is.
      const next = await call<{ next: string }>('start', {
        email: address || undefined, company: (withEmail && company.trim()) || undefined, business, source: visitSource(),
        accepted_terms: true, human_token: humanToken || undefined,
      });
      if (next.next === 'code') {
        setCodeFor(address);
        setBusy(false);
      } else open();
    });
  };

  const verify = (event: React.FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setFieldError(t('code_rule'));
      return;
    }
    setFieldError('');
    void run(async () => {
      await call('verify', { email: codeFor, code: code.trim(), company: company.trim() || undefined, business, source: visitSource() });
      open();
    });
  };

  const humanReady = !config?.human_check_site_key || Boolean(humanToken);
  useEffect(() => {
    if (!auto || autoStarted.current || !config?.enabled || !humanReady) return;
    autoStarted.current = true;
    start();
    // start reads the current form; it runs once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, config, humanReady]);

  const signIn = (mode: 'signin' | 'signup' = 'signin') => openAuthModal({ mode, next: '/chat' });

  if (config === undefined) {
    return (
      <AicserUi>
        <div className="flex justify-center" style={{ paddingTop: '20vh', paddingBottom: '20vh' }}><Spinner className="size-8" /></div>
      </AicserUi>
    );
  }
  const businesses = config?.businesses?.length ? config.businesses : Object.keys(KNOWN).map((key) => ({ key, label: key }));
  const ready = humanReady;

  if (auto && config?.enabled && !error) {
    return (
      <AicserUi>
        <main className="mx-auto flex w-full flex-col items-center gap-4 px-4 text-center" style={{ maxWidth: 440, margin: '18vh auto' }}>
          <Spinner className="size-7" />
          <h1 className="m-0 text-xl font-semibold">{t('opening_trial')}</h1>
          <p className="m-0 text-sm text-muted-foreground">{t('opening_trial_body')}</p>
          <div ref={humanBox} />
          <div className="flex flex-wrap items-center justify-center gap-4 text-sm">
            <Button type="button" variant="link" className="h-auto p-0" onClick={() => setAuto(false)}>{t('choose_business')}</Button>
            <Button type="button" variant="link" className="h-auto p-0 text-muted-foreground" onClick={() => signIn()}>{t('have_account')}</Button>
          </div>
        </main>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <main className="mx-auto w-full px-4" style={{ maxWidth: 560, margin: '8vh auto' }}>
        <h1 className="mb-1 text-2xl font-semibold">{t('try_heading')}</h1>
        <p className="mb-6 text-sm text-muted-foreground">{t('try_subtitle')}</p>
        {!config?.enabled ? (
          <Alert variant="info" title={t('unavailable')} />
        ) : codeFor ? (
          <form className="flex flex-col gap-4" onSubmit={verify}>
            <Field data-invalid={fieldError ? true : undefined}>
              <FieldLabel htmlFor="try-code">{t('code_label', { email: codeFor })}</FieldLabel>
              <Input id="try-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code}
                aria-invalid={Boolean(fieldError)} onChange={(e) => { setCode(e.target.value); setFieldError(''); }} />
              <FieldError>{fieldError}</FieldError>
            </Field>
            {error ? <Alert variant="destructive" title={error} /> : null}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? <Spinner /> : null}
              {t('verify')}
            </Button>
          </form>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={start}>
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 text-sm font-medium">{t('business_question')}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup">
                {businesses.map((item) => {
                  const Icon = KNOWN[item.key] ?? ShoppingBag;
                  const chosen = item.key === business;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      onClick={() => setBusiness(item.key)}
                      className={`flex min-h-16 flex-col items-start gap-1.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${
                        chosen ? 'border-primary bg-primary/5 text-foreground' : 'border-border hover:bg-muted'
                      }`}
                    >
                      <Icon className={`size-4 ${chosen ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden />
                      {KNOWN[item.key] ? t(`business_${item.key}`) : item.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {withEmail ? (
              <div className="flex flex-col gap-3">
                <Field data-invalid={fieldError ? true : undefined}>
                  <FieldLabel htmlFor="try-email">{t('email')}</FieldLabel>
                  <Input id="try-email" type="email" autoComplete="email" autoFocus value={email} aria-invalid={Boolean(fieldError)}
                    onChange={(e) => { setEmail(e.target.value); setFieldError(''); }} />
                  <FieldError>{fieldError}</FieldError>
                </Field>
                <Field>
                  <FieldLabel htmlFor="try-company">{t('company_optional')}</FieldLabel>
                  <Input id="try-company" autoComplete="organization" maxLength={120} value={company} onChange={(e) => setCompany(e.target.value)} />
                </Field>
              </div>
            ) : null}

            <div ref={humanBox} />
            {error ? <Alert variant="destructive" title={error} /> : null}
            {errorCode === 'device_used' ? (
              <Button type="button" size="lg" className="w-full" onClick={() => signIn('signup')}>{t('create_free_account')}</Button>
            ) : null}
            <Button type="submit" size="lg" className="w-full" disabled={!ready || busy}>
              {busy ? <Spinner /> : null}
              {withEmail ? t('start_with_email') : t('start_exploring')}
            </Button>
            <p className="m-0 text-xs text-muted-foreground">
              {t('fine_print', { days: withEmail ? config.verified_days : config.guest_days })}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <Button type="button" variant="link" className="h-auto p-0" onClick={() => { setWithEmail((v) => !v); setFieldError(''); }}>
                {withEmail ? t('without_email') : t('with_email_offer', { days: config.verified_days })}
              </Button>
              <Link
                href="/login"
                className="text-muted-foreground hover:text-foreground"
                onClick={(event) => {
                  event.preventDefault();
                  signIn();
                }}
              >
                {t('have_account')}
              </Link>
            </div>
          </form>
        )}
      </main>
    </AicserUi>
  );
}
