export const THEME_MODE_KEY = 'aiser_theme_mode';
export const BRAND_THEME_KEY = 'aiser_brand_theme_vars';
export const LEGACY_DARK_MODE_KEY = 'darkMode';
export const THEME_PREFERENCE_EVENT = 'aiser-theme-preference';

export type ThemeMode = 'light' | 'dark' | 'auto';

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'auto';
}

/** Reads the persisted theme mode, falling back to 'auto' (follow device) if unset or invalid. */
export function readThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const stored = window.localStorage.getItem(THEME_MODE_KEY);
    if (isThemeMode(stored)) return stored;
    const legacy = window.localStorage.getItem(LEGACY_DARK_MODE_KEY);
    if (legacy === 'true') return 'dark';
    if (legacy === 'false') return 'light';
  } catch {
    // ignore storage access errors
  }
  return 'auto';
}

/** Persists the theme mode and notifies listeners on the current window. */
export function writeThemeMode(mode: ThemeMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_MODE_KEY, mode);
    if (mode === 'auto') {
      window.localStorage.removeItem(LEGACY_DARK_MODE_KEY);
    } else {
      window.localStorage.setItem(LEGACY_DARK_MODE_KEY, mode === 'dark' ? 'true' : 'false');
    }
    window.dispatchEvent(new Event(THEME_PREFERENCE_EVENT));
  } catch {
    // ignore storage access errors
  }
}
