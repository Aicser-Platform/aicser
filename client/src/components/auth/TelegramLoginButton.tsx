'use client';

/**
 * "Log in with Telegram" (Telegram's Login Widget). Shown on the cloud when the bot is set up
 * (NEXT_PUBLIC_TELEGRAM_BOT_USERNAME; the bot's domain must be set in BotFather with /setdomain). Telegram signs who
 * the person is; the server checks it and signs them in to the linked account, or sends them to /telegram-link to
 * link the account they have or make one (server: telegram/linking.py).
 *
 * Telegram's widget renders a white "Username invalid" strip when the bot name is wrong — never mount it
 * unless the name looks like a real bot username (…bot).
 *
 * It also renders "Bot domain invalid" when the page origin is not the domain registered with BotFather
 * (localhost / 127.0.0.1 / private IPs never match). Skip the widget there so login stays clean; the
 * bot token stays server-side only (TELEGRAM_BOT_TOKEN) and is never needed in the browser.
 */
import React, { useEffect, useRef, useState } from 'react';
import { fetchApi } from '@/utils/api';
import { setCeBearerToken } from '@/auth/ce/bearerToken';
import { plainError } from '@/lib/ui/plainError';

/** BotFather names: 5–32 chars, [A-Za-z0-9_], must end with "bot". Accept a leading @. */
function normalizeBotUsername(raw: string): string | null {
  const name = raw.trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9_]{5,32}$/.test(name)) return null;
  if (!/bot$/i.test(name)) return null;
  return name;
}

/** Origins Telegram's Login Widget can never accept (BotFather /setdomain needs a public host). */
function isTelegramWidgetOrigin(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
    return false;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false; // bare IPv4
  if (!host.includes('.')) return false; // an internal name (a container, a machine on the LAN)
  if (host.endsWith('.local') || host.endsWith('.internal')) return false;
  return true;
}

const BOT = normalizeBotUsername(process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || '');

export function TelegramLoginButton({ next = '/' }: { next?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [originOk, setOriginOk] = useState(false);

  useEffect(() => {
    setOriginOk(typeof window !== 'undefined' && isTelegramWidgetOrigin(window.location.hostname));
  }, []);

  useEffect(() => {
    if (!BOT || !originOk || !host.current) return;
    (window as unknown as Record<string, unknown>).onAicserTelegramAuth = async (user: Record<string, unknown>) => {
      try {
        const r = await fetchApi<{ access_token?: string; link_needed?: boolean; ticket?: string }>('/v1/telegram/login', {
          method: 'POST',
          body: JSON.stringify({ widget: user }),
        });
        if (r.link_needed && r.ticket) {
          // Not linked yet: link the account they have, or make one (no second account from Telegram).
          window.location.assign(`/telegram-link?${new URLSearchParams({ ticket: r.ticket, next }).toString()}`);
          return;
        }
        if (r.access_token) setCeBearerToken(r.access_token);
        window.location.replace(next);
      } catch (e) {
        setProblem(plainError(e));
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
    return () => {
      el.innerHTML = '';
      delete (window as unknown as Record<string, unknown>).onAicserTelegramAuth;
    };
  }, [next, originOk]);

  if (!BOT || !originOk) return null;
  return (
    <div className="login-telegram" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, marginTop: 12 }}>
      <div ref={host} />
      {problem ? <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--ant-color-error, #d4380d)' }}>{problem}</p> : null}
    </div>
  );
}

export default TelegramLoginButton;
