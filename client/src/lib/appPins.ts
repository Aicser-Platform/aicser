/** Apps pinned in this browser. The same list sorts the Apps page and fills the sidebar under Apps. */

export const APP_PINS_KEY = 'aicser:apps:pins';
export const APP_PINS_EVENT = 'aicser:apps-pins';

const MINI_APPS = new Set(['crm', 'accounting', 'operations', 'projects']);

export function readAppPins(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(APP_PINS_KEY) || '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function writeAppPins(ids: string[]) {
  try {
    window.localStorage.setItem(APP_PINS_KEY, JSON.stringify(ids));
  } catch {
    /* this browser only */
  }
  window.dispatchEvent(new Event(APP_PINS_EVENT));
}

/** Where a pin opens: the app's own screen, not the table editor. */
export function pinnedAppHref(app: { id: string; template?: string | null }): string {
  if (app.template === 'shop') return '/shop';
  if (app.template && MINI_APPS.has(app.template)) return `/m/${encodeURIComponent(app.id)}`;
  return `/apps?app=${encodeURIComponent(app.id)}`;
}
