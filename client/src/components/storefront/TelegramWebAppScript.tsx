import React from 'react';
import Script from 'next/script';
import { headers } from 'next/headers';

/** Telegram's Mini App SDK (window.Telegram.WebApp: initData, start_param, buttons, theme). */
export const TELEGRAM_WEB_APP_SDK = 'https://telegram.org/js/telegram-web-app.js';

/**
 * Loads Telegram's WebApp SDK on the Mini App pages (/tg/*, /store/*). Without it window.Telegram.WebApp never exists:
 * a store opened from the marketplace (a new page, no #tgWebAppData) had no initData and never signed the buyer in,
 * and t.me/<bot>/shop?startapp=<code> couldn't read its start parameter. The SDK also keeps the launch data in
 * sessionStorage across those page loads. Carries this response's CSP nonce.
 */
export async function TelegramWebAppScript() {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return <Script src={TELEGRAM_WEB_APP_SDK} strategy="afterInteractive" nonce={nonce} />;
}
