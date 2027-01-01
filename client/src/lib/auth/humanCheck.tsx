'use client';

/**
 * The human check (Cloudflare Turnstile) on sign-up, sign-in and password reset. Shown only when
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY is set (the server checks with TURNSTILE_SECRET_KEY). A token works once, so every
 * attempt takes it and the widget fetches a fresh one.
 */

import { useEffect, useRef } from 'react';

const SITE_KEY = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '').trim();
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

let token = '';
const widgets = new Set<string>();
let loading: Promise<Turnstile> | null = null;

export function humanCheckOn(): boolean {
  return Boolean(SITE_KEY);
}

/** The current token, once: the next attempt needs a new one. */
export function takeHumanToken(): string | undefined {
  const current = token;
  token = '';
  const api = (window as unknown as { turnstile?: Turnstile }).turnstile;
  if (current && api) widgets.forEach((id) => api.reset(id));
  return current || undefined;
}

function loadTurnstile(): Promise<Turnstile> {
  const ready = (window as unknown as { turnstile?: Turnstile }).turnstile;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => {
      const api = (window as unknown as { turnstile?: Turnstile }).turnstile;
      if (api) resolve(api);
      else reject(new Error('unavailable'));
    };
    script.onerror = () => {
      loading = null;
      reject(new Error('unavailable'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** The widget. Renders nothing when the check is off. */
export function HumanCheck() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!SITE_KEY || !box.current) return;
    const element = box.current;
    let id = '';
    let gone = false;
    loadTurnstile()
      .then((api) => {
        if (gone) return;
        id = api.render(element, {
          sitekey: SITE_KEY,
          theme: 'auto',
          size: 'flexible',
          callback: (value: string) => {
            token = value;
          },
          'expired-callback': () => {
            token = '';
          },
          'error-callback': () => {
            token = '';
          },
        });
        widgets.add(id);
      })
      .catch(() => undefined); // the server says so calmly if a check was needed
    return () => {
      gone = true;
      if (!id) return;
      widgets.delete(id);
      (window as unknown as { turnstile?: Turnstile }).turnstile?.remove(id);
    };
  }, []);
  if (!SITE_KEY) return null;
  return <div ref={box} className="min-h-[65px]" />;
}
