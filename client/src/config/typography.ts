/**
 * Multilingual typography — Geist (the desktop app's face) for Latin text, then the Noto Sans family with
 * script-specific variants: Khmer, Thai, Chinese and Japanese characters fall through to their own fonts.
 * Used by layout, LocaleProvider, ThemeProvider, and BrandThemeProvider defaults.
 */

/** The interface faces ship with the app (OFL, @fontsource, styles/ui-fonts.css): no page asks Google for fonts —
 *  an AicserAI-only deployment sends nothing outside, and every browser draws the same letters. */
export const UI_FONTS_BUNDLED = true;

const SYSTEM_FALLBACK =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** Full stack when locale is unknown — covers all supported scripts. */
export const MULTILINGUAL_FONT_STACK = [
  '"Geist Variable", "Geist"',
  '"Noto Sans Variable", "Noto Sans"',
  '"Noto Sans SC Variable", "Noto Sans SC"',
  '"Noto Sans JP Variable", "Noto Sans JP"',
  '"Noto Sans Thai Variable", "Noto Sans Thai"',
  '"Kantumruy Pro Variable", "Kantumruy Pro"',
  '"Noto Sans Khmer Variable", "Noto Sans Khmer"',
  SYSTEM_FALLBACK,
].join(', ');

/** Locale-optimized stacks — primary script family first for better shaping. */
export const LOCALE_FONT_STACK: Record<string, string> = {
  en: `"Geist Variable", "Geist", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  id: `"Geist Variable", "Geist", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  de: `"Geist Variable", "Geist", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  es: `"Geist Variable", "Geist", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  fr: `"Geist Variable", "Geist", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  // Geist has no Vietnamese subset: mixing faces per letter looks broken, so Vietnamese keeps Noto Sans.
  vi: `"Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  zh: `"Geist Variable", "Geist", "Noto Sans SC Variable", "Noto Sans SC", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  ja: `"Geist Variable", "Geist", "Noto Sans JP Variable", "Noto Sans JP", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  th: `"Geist Variable", "Geist", "Noto Sans Thai Variable", "Noto Sans Thai", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
  // Kantumruy Pro first (built for UI text), Noto Sans Khmer as the
  // broader-coverage fallback — same "script-specific face, then Noto,
  // then system" pattern as zh/ja/th above.
  km: `"Geist Variable", "Geist", "Kantumruy Pro Variable", "Kantumruy Pro", "Noto Sans Khmer Variable", "Noto Sans Khmer", "Noto Sans Variable", "Noto Sans", ${SYSTEM_FALLBACK}`,
};

export function getFontStackForLocale(locale: string): string {
  return LOCALE_FONT_STACK[locale] || MULTILINGUAL_FONT_STACK;
}

export function applyTypographyForLocale(locale: string): void {
  if (typeof document === 'undefined') return;
  const stack = getFontStackForLocale(locale);
  document.documentElement.lang = locale;
  document.documentElement.dataset.locale = locale;
  document.documentElement.style.setProperty('--font-sans', stack);
  document.documentElement.style.setProperty('--ant-font-family', stack);
}
