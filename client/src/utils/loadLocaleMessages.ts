import { DEFAULT_LOCALE } from '@/config/locales';
import { isMessageLocale } from '@/config/localeMessages';

declare global {
  interface Window {
    __aicserLocales?: Record<string, Promise<Response | null> | undefined>;
  }
}

/**
 * Load translation JSON at runtime (not via webpack) so Docker/WSL dev mounts
 * do not trip HMR with transient empty reads on large locale files.
 */
export async function loadLocaleMessages(locale: string): Promise<Record<string, unknown>> {
  const code = isMessageLocale(locale) ? locale : DEFAULT_LOCALE;
  // The page's head already asked for the first one (app/layout.tsx), before this code had even loaded.
  const early = (typeof window !== 'undefined' && window.__aicserLocales) || {};
  const started = early[code];
  delete early[code];
  const res = (await started) ?? (await fetch(`/api/locales/${encodeURIComponent(code)}`));
  if (!res.ok) {
    throw new Error(`Failed to load locale "${code}" (${res.status})`);
  }
  const data = (await res.json()) as Record<string, unknown>;
  if (!data || typeof data !== 'object') {
    throw new Error(`Invalid locale payload for "${code}"`);
  }
  return data;
}
