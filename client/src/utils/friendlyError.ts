import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { formatUserFacingApiError } from './userFacingApiError';

type Translate = (key: string, values?: Record<string, string | number | Date>) => string;

/**
 * Returns a user-facing error message for toast/inline display.
 * Never leaks raw JS `Error.message` or 5xx/network internals.
 */
export function friendlyError(err: unknown, fallbackMessage: string, t?: Translate): string {
  const status =
    (err as { status?: number; response?: { status?: number } } | null)?.status ??
    (err as { response?: { status?: number } } | null)?.response?.status;

  if (status === 0 || (typeof status === 'number' && status >= 500)) {
    return fallbackMessage;
  }

  if (t) {
    return formatUserFacingApiError(err, fallbackMessage, t);
  }

  return fallbackMessage;
}

/** For toasts with no message of their own: a stable, translated "something went wrong". */
export function useFriendlyMessage(): (err: unknown) => string {
  const t = useTranslations('friendly_error');
  return useCallback((err: unknown) => friendlyError(err, t('generic')), [t]);
}
