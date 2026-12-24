import React from 'react';
import { TelegramWebAppScript } from '@/components/storefront/TelegramWebAppScript';

/** Telegram Mini App pages (/tg sign-in, /tg/m marketplace, /tg/s/{code} store): Telegram's WebApp SDK on each. */
export default function TelegramLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TelegramWebAppScript />
      {children}
    </>
  );
}
