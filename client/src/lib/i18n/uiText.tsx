'use client';

/**
 * Fixed interface words, looked up by their English wording in the `ui_text` messages. For text that has no place of
 * its own in the messages; a word not translated yet, or shown outside the app's providers, stays in English.
 *   <UiText s="No description" />      in JSX
 *   const uiText = useUiText();        for attributes and messages: aria-label={uiText('Close')}
 */
import { useCallback } from 'react';
import { useTranslations } from 'next-intl';

/** The key of a wording: its letters and digits, small, joined by "_". */
export const uiTextKey = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 90) + (/:$/.test(s) ? '__colon' : /\($/.test(s) ? '__open' : '');

export function useUiText(): (s: string) => string {
  let t: ReturnType<typeof useTranslations> | null = null;
  try {
    // Not conditional: it runs on every render, and throws only where there is no provider, which never changes for a
    // mounted component, so the order of hooks stays the same.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    t = useTranslations('ui_text');
  } catch {
    t = null; // no provider here (an embed, a dialog mounted on its own)
  }
  return useCallback(
    (s: string) => {
      const key = uiTextKey(s) as never;
      return t?.has?.(key) ? t(key) : s;
    },
    [t],
  );
}

export function UiText({ s }: { s: string }) {
  return <>{useUiText()(s)}</>;
}
