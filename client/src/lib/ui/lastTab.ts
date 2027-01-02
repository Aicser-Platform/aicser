/** The tab last open on a page with section tabs (AI team, Company), kept in this browser, so the sidebar opens where
 * the person was instead of the page's first tab. Only a link to the page itself resumes; other links go where they say. */
const KEY = 'aicser-last-tab';

function kept(): Record<string, string> {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Remember ``tab`` for ``path`` ('' or none = the first tab, which forgets it). */
export function rememberTab(path: string, tab?: string | null): void {
  try {
    const now = kept();
    if (tab) now[path] = tab;
    else delete now[path];
    window.localStorage.setItem(KEY, JSON.stringify(now));
  } catch {
    /* private mode: nothing kept */
  }
}

/** Where a sidebar link to ``href`` should open: its page's last tab when ``href`` names the page alone. */
export function resumeHref(href: string): string {
  if (typeof window === 'undefined' || href.includes('?')) return href;
  const tab = kept()[href];
  return tab ? `${href}?tab=${encodeURIComponent(tab)}` : href;
}
