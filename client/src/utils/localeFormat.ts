/**
 * Locale-aware number, currency, and date formatting helpers that follow the
 * application's active locale (`aiser_locale`) rather than the browser default.
 */

const INTL_LOCALE_MAP: Record<string, string> = {
  en: 'en-US',
  id: 'id-ID',
  zh: 'zh-CN',
  ja: 'ja-JP',
  km: 'km-KH',
  th: 'th-TH',
  vi: 'vi-VN',
  fr: 'fr-FR',
  de: 'de-DE',
  es: 'es-ES',
};

export function getAppLocale(): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage?.getItem('aiser_locale');
      if (saved) return saved;
    } catch {
      // ignore storage access errors
    }
    const htmlLang = document.documentElement?.lang;
    if (htmlLang) return htmlLang;
  }
  return 'en';
}

export function toIntlLocale(locale?: string): string {
  const base = (locale || getAppLocale()).trim().toLowerCase();
  if (INTL_LOCALE_MAP[base]) return INTL_LOCALE_MAP[base];
  const short = base.split(/[-_]/)[0];
  return INTL_LOCALE_MAP[short] || base || 'en-US';
}

export function toEChartsLocale(locale?: string): string {
  const base = (locale || getAppLocale()).trim();
  const short = base.split(/[-_]/)[0].toUpperCase();
  return short || 'EN';
}

export function formatNumber(
  value: number | string | null | undefined,
  options?: Intl.NumberFormatOptions,
  locale?: string,
): string {
  if (value === null || value === undefined || value === '') return '';
  const num = typeof value === 'number' ? value : Number(value);
  if (Number.isNaN(num)) return String(value);
  return new Intl.NumberFormat(toIntlLocale(locale), options).format(num);
}

export function formatCurrency(
  value: number | string | null | undefined,
  currency?: string,
  options?: Intl.NumberFormatOptions,
  locale?: string,
): string {
  if (value === null || value === undefined || value === '') return '';
  const num = typeof value === 'number' ? value : Number(value);
  if (Number.isNaN(num)) return String(value);
  const resolvedLocale = locale || getAppLocale();
  const defaultCurrency = resolvedLocale.toLowerCase().startsWith('id') ? 'IDR' : 'USD';
  return new Intl.NumberFormat(toIntlLocale(resolvedLocale), {
    style: 'currency',
    currency: currency || defaultCurrency,
    ...options,
  }).format(num);
}

export function formatDate(
  value: Date | string | number | null | undefined,
  options?: Intl.DateTimeFormatOptions,
  locale?: string,
): string {
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(toIntlLocale(locale), options).format(date);
}
