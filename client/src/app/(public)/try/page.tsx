'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { clearIntentionalLogout } from '@/auth/logoutBarrier';
import { clearCeBearerToken } from '@/auth/ce/bearerToken';
import { signedInAccount } from '@/lib/trySession';
import { resetWorkspaceScope } from '@/utils/resetWorkspaceScope';
import { openAuthModal } from '@/components/auth/AuthModal';
import { UiText, useUiText } from '@/lib/i18n/uiText';

interface SandboxConfig {
  enabled: boolean;
  human_check_site_key: string | null;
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

const BUSINESS_KEY = 'aicser.try.business';
const REF_KEY = 'aicser.try.ref';

function rememberedBusiness(): string {
  try {
    return localStorage.getItem(BUSINESS_KEY) || 'ecommerce';
  } catch {
    return 'ecommerce';
  }
}

function visitRefCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get('ref') || params.get('invite') || params.get('perk') || '').trim();
    if (/^[A-Za-z0-9_-]{4,32}$/.test(raw)) {
      localStorage.setItem(REF_KEY, raw.toUpperCase());
      return raw.toUpperCase();
    }
    const saved = (localStorage.getItem(REF_KEY) || '').trim();
    return /^[A-Za-z0-9_-]{4,32}$/.test(saved) ? saved : '';
  } catch {
    return '';
  }
}

function visitSource(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get('from') || params.get('utm_source') || '').toLowerCase();
  return /^[a-z0-9_-]{1,40}$/.test(raw) ? raw : undefined;
}

/**
 * Opens Ask on sample data. No account and no industry form: the data panel switches the industry
 * once they are in. Log in and a free account are offered inside the app.
 */
export default function TryPage() {
  const uiText = useUiText();
  const t = useTranslations('sandbox');
  const [config, setConfig] = useState<SandboxConfig | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [humanToken, setHumanToken] = useState('');
  const [refCode, setRefCode] = useState('');
  const [showCodeInput, setShowCodeInput] = useState(false);
  const humanBox = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => {
    setRefCode(visitRefCode());
    let live = true;
    void signedInAccount().then((account) => {
      if (!live) return;
      // Already signed in: their own workspace, untouched (a trial would replace the session with a guest's).
      if (account) window.location.replace('/');
      else call<SandboxConfig>('config').then(setConfig).catch(() => setConfig(null));
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const siteKey = config?.human_check_site_key;
    if (!siteKey || !humanBox.current) return;
    const box = humanBox.current;
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    script.async = true;
    script.onload = () => (window as unknown as { turnstile: Turnstile }).turnstile.render(box, {
      sitekey: siteKey,
      callback: setHumanToken,
    });
    document.head.appendChild(script);
  }, [config]);

  const open = () => {
    clearIntentionalLogout();
    clearCeBearerToken();
    resetWorkspaceScope();
    window.location.assign('/chat');
  };

  const humanReady = !config?.human_check_site_key || Boolean(humanToken);

  useEffect(() => {
    if (started.current || !config?.enabled || !humanReady) return;
    started.current = true;
    const business = rememberedBusiness();
    const activeRef = (refCode || visitRefCode()).trim() || undefined;
    void call<{ next: string }>('start', {
      business,
      source: visitSource(),
      ref_code: activeRef,
      accepted_terms: true,
      human_token: humanToken || undefined,
    }).then((next) => {
      if (next.next === 'open') open();
      else {
        started.current = false;
        setError(t('failed'));
      }
    }).catch((err: Error) => {
      started.current = false;
      setError(err.message || t('failed'));
    });
  }, [config, humanReady, humanToken, refCode, t]);

  if (config === undefined) {
    return (
      <AicserUi>
        <div className="flex justify-center" style={{ paddingTop: '20vh' }}><Spinner className="size-8" /></div>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <main className="mx-auto flex w-full flex-col items-center gap-4 px-4 text-center" style={{ maxWidth: 440, margin: '18vh auto' }}>
        {!config?.enabled ? (
          <Alert variant="info" title={t('unavailable')} />
        ) : error ? (
          <>
            <Alert variant="destructive" title={error} />
            <Button type="button" onClick={() => openAuthModal({ mode: 'signup', next: '/chat' })}>{t('create_free_account')}</Button>
            <Button type="button" variant="link" onClick={() => openAuthModal({ next: '/chat' })}>{t('sign_in')}</Button>
          </>
        ) : (
          <>
            <Spinner className="size-7" />
            <h1 className="m-0 text-xl font-semibold">{t('opening_trial')}</h1>
            <p className="m-0 text-sm text-muted-foreground">{t('opening_trial_body')}</p>
            {refCode ? (
              <Badge variant="secondary" className="text-xs">
                <UiText s="Perk code applied:" /> {refCode}
              </Badge>
            ) : config?.human_check_site_key && !humanToken ? (
              showCodeInput ? (
                <div className="flex w-full max-w-xs items-center gap-2">
                  <Input
                    value={refCode}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
                      setRefCode(val);
                      try {
                        if (val) localStorage.setItem(REF_KEY, val);
                        else localStorage.removeItem(REF_KEY);
                      } catch {
                        // ignore storage errors
                      }
                    }}
                    placeholder={uiText("Optional perk or referral code")}
                    className="h-8 text-xs"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowCodeInput(true)}
                  className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  <UiText s="Have a referral or perk code? (Optional)" />
                </button>
              )
            ) : null}
            <div ref={humanBox} />
          </>
        )}
      </main>
    </AicserUi>
  );
}
