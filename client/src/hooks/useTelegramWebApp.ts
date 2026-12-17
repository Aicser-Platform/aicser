'use client';

import { useEffect, useRef } from 'react';

type TgMainButton = {
  setText?: (text: string) => void;
  show?: () => void;
  hide?: () => void;
  enable?: () => void;
  disable?: () => void;
  showProgress?: (leaveActive?: boolean) => void;
  hideProgress?: () => void;
  onClick?: (cb: () => void) => void;
  offClick?: (cb: () => void) => void;
};

type TgBackButton = {
  show?: () => void;
  hide?: () => void;
  onClick?: (cb: () => void) => void;
  offClick?: (cb: () => void) => void;
};

type TgHapticFeedback = {
  impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
  notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
  selectionChanged?: () => void;
};

export type TelegramWebAppHandle = {
  initData?: string;
  initDataUnsafe?: {
    start_param?: string;
    user?: {
      id?: number;
      first_name?: string;
      last_name?: string;
      username?: string;
      photo_url?: string;
      language_code?: string;
    };
  };
  ready?: () => void;
  expand?: () => void;
  MainButton?: TgMainButton;
  BackButton?: TgBackButton;
  HapticFeedback?: TgHapticFeedback;
};

export function getTelegramWebApp(): TelegramWebAppHandle | null {
  if (typeof window === 'undefined') return null;
  const tg = (window as unknown as { Telegram?: { WebApp?: TelegramWebAppHandle } }).Telegram?.WebApp;
  return tg && (tg.initData || tg.MainButton || tg.BackButton) ? tg : null;
}

export function isInsideTelegramWebApp(): boolean {
  const tg = getTelegramWebApp();
  return Boolean(tg && tg.initData && tg.initData.length > 0);
}

export function hapticImpact(style: 'light' | 'medium' | 'heavy' = 'light'): void {
  try {
    getTelegramWebApp()?.HapticFeedback?.impactOccurred?.(style);
  } catch {
    // ignore outside Telegram
  }
}

export function hapticNotify(type: 'success' | 'error' | 'warning'): void {
  try {
    getTelegramWebApp()?.HapticFeedback?.notificationOccurred?.(type);
  } catch {
    // ignore outside Telegram
  }
}

export function useTelegramBackButton(visible: boolean, onBack: () => void): void {
  const cbRef = useRef(onBack);
  cbRef.current = onBack;

  useEffect(() => {
    if (!isInsideTelegramWebApp()) return;
    const bb = getTelegramWebApp()?.BackButton;
    if (!bb) return;
    const handler = () => {
      hapticImpact('light');
      cbRef.current();
    };
    if (visible) {
      bb.onClick?.(handler);
      bb.show?.();
    } else {
      bb.hide?.();
    }
    return () => {
      bb.offClick?.(handler);
      bb.hide?.();
    };
  }, [visible]);
}

export function useTelegramMainButton(opts: {
  visible: boolean;
  text: string;
  disabled?: boolean;
  loading?: boolean;
  onClick: () => void;
}): void {
  const cbRef = useRef(opts.onClick);
  cbRef.current = opts.onClick;

  useEffect(() => {
    if (!isInsideTelegramWebApp()) return;
    const mb = getTelegramWebApp()?.MainButton;
    if (!mb) return;
    const handler = () => {
      hapticImpact('medium');
      cbRef.current();
    };
    if (opts.visible) {
      mb.setText?.(opts.text);
      if (opts.disabled) mb.disable?.();
      else mb.enable?.();
      if (opts.loading) mb.showProgress?.(false);
      else mb.hideProgress?.();
      mb.onClick?.(handler);
      mb.show?.();
    } else {
      mb.hideProgress?.();
      mb.hide?.();
    }
    return () => {
      mb.offClick?.(handler);
      mb.hideProgress?.();
      mb.hide?.();
    };
  }, [opts.visible, opts.text, opts.disabled, opts.loading]);
}
