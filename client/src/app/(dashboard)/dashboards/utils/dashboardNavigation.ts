/**
 * How a dashboard's pages are navigated when people read it (shared links, embeds, view mode).
 * Stored on the dashboard's config as `navigation`; "auto" follows the page count.
 */

export type NavigationStyle = 'auto' | 'tabs' | 'side' | 'none';
export type HomeSetting = 'auto' | 'on' | 'off';
export type DashboardNavigation = { style?: NavigationStyle; home?: HomeSetting };
export type ResolvedNavigation = { style: 'tabs' | 'side' | 'none'; home: boolean };

const STYLES = new Set<NavigationStyle>(['auto', 'tabs', 'side', 'none']);
const HOMES = new Set<HomeSetting>(['auto', 'on', 'off']);

export function navigationFromConfig(config: unknown): DashboardNavigation {
  const nav = (config as { navigation?: Record<string, unknown> } | null | undefined)?.navigation;
  const style = typeof nav?.style === 'string' && STYLES.has(nav.style as NavigationStyle) ? (nav.style as NavigationStyle) : 'auto';
  const home = typeof nav?.home === 'string' && HOMES.has(nav.home as HomeSetting) ? (nav.home as HomeSetting) : 'auto';
  return { style, home };
}

/**
 * Automatic, as people read it in the app: one page has nothing to navigate, two to four get tabs,
 * five or more a side navigation. Shared links and embeds are apps by default: side navigation
 * from two pages. A home of page cards opens dashboards of three or more pages. The author's
 * own choice always wins.
 */
export function resolveNavigation(
  nav: DashboardNavigation | undefined,
  pageCount: number,
  context: 'studio' | 'app' = 'studio',
): ResolvedNavigation {
  const style = nav?.style ?? 'auto';
  const sideFrom = context === 'app' ? 2 : 5;
  const resolvedStyle: ResolvedNavigation['style'] =
    pageCount <= 1 ? 'none' : style === 'auto' ? (pageCount >= sideFrom ? 'side' : 'tabs') : style;
  const home = pageCount >= 2 && (nav?.home === 'on' || ((nav?.home ?? 'auto') === 'auto' && pageCount >= 3));
  // A home needs a way back to it: with no navigation, show the side navigation.
  return { style: home && resolvedStyle === 'none' ? 'side' : resolvedStyle, home };
}

/** The id the viewer uses for the home of page cards (never a real page id). */
export const HOME_PAGE_ID = '__home__';
