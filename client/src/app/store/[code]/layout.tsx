import React from 'react';
import { TelegramWebAppScript } from '@/components/storefront/TelegramWebAppScript';

/** The web storefront also opens inside Telegram (shared links, the bot's buttons): load the WebApp SDK there too. */
export default function WebStorefrontLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TelegramWebAppScript />
      {children}
    </>
  );
}
