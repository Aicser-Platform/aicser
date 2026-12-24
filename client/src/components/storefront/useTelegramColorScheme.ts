'use client';

import { useEffect } from 'react';

type TgThemeWebApp = {
  initData?: string;
  colorScheme?: 'light' | 'dark';
  onEvent?: (event: 'themeChanged', cb: () => void) => void;
  offEvent?: (event: 'themeChanged', cb: () => void) => void;
};

function tgWebApp(): TgThemeWebApp | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Telegram?: { WebApp?: TgThemeWebApp } }).Telegram?.WebApp;
}

/**
 * Inside Telegram the storefront follows the chat's light/dark theme (WebApp.colorScheme, live on `themeChanged`).
 * Outside Telegram nothing changes: the root layout already applies the saved app theme or prefers-color-scheme.
 * The page's own theme is put back on unmount.
 */
export function useTelegramColorScheme(): void {
  useEffect(() => {
    const tg = tgWebApp();
    if (!tg?.initData || !tg.colorScheme) return;
    const root = document.documentElement;
    const hadDark = root.classList.contains('dark');
    const prevTheme = root.getAttribute('data-theme');
    const apply = () => {
      const dark = tgWebApp()?.colorScheme === 'dark';
      root.classList.toggle('dark', dark);
      root.setAttribute('data-theme', dark ? 'dark' : 'light');
    };
    apply();
    tg.onEvent?.('themeChanged', apply);
    return () => {
      tg.offEvent?.('themeChanged', apply);
      root.classList.toggle('dark', hadDark);
      if (prevTheme === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', prevTheme);
    };
  }, []);
}
