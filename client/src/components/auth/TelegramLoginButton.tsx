'use client';

/**
 * "Log in with Telegram" (Telegram's Login Widget). Shown on the cloud when the bot is set up
 * (NEXT_PUBLIC_TELEGRAM_BOT_USERNAME; the bot's domain must be set in BotFather with /setdomain). Telegram signs who
 * the person is; the server checks it and signs them in, or creates their account (server: telegram/signup.py).
 */
import React, { useEffect, useRef, useState } from 'react';
import { fetchApi } from '@/utils/api';
import { setCeBearerToken } from '@/auth/ce/bearerToken';

const BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || '';

export function TelegramLoginButton({ next = '/' }: { next?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!BOT || !host.current) return;
    (window as unknown as Record<string, unknown>).onAicserTelegramAuth = async (user: Record<string, unknown>) => {
      try {
        const r = await fetchApi<{ access_token: string }>('/v1/telegram/login', { method: 'POST', body: JSON.stringify({ widget: user }) });
        if (r.access_token) setCeBearerToken(r.access_token);
        window.location.replace(next);
      } catch (e) {
        setProblem(e instanceof Error ? e.message : String(e));
      }
    };
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.async = true;
    script.setAttribute('data-telegram-login', BOT);
    script.setAttribute('data-size', 'large');
    script.setAttribute('data-radius', '8');
    script.setAttribute('data-request-access', 'write');
    script.setAttribute('data-onauth', 'onAicserTelegramAuth(user)');
    const el = host.current;
    el.appendChild(script);
    return () => { el.innerHTML = ''; };
  }, [next]);

  if (!BOT) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, marginTop: 12 }}>
      <div ref={host} />
      {problem ? <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--ant-color-error, #d4380d)' }}>{problem}</p> : null}
    </div>
  );
}

export default TelegramLoginButton;
