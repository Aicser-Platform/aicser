/** The app's language for dates and numbers outside React. `undefined` would follow the browser's language instead. */
export const appLocale = (): string | undefined =>
  (typeof document === 'undefined' ? undefined : document.documentElement.lang || undefined);
