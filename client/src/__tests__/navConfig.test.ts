import { describe, expect, it } from 'vitest';
import {
  buildEnterpriseSidebarItems,
  defaultFoldedSections,
  filterSidebarItems,
  flattenNavLinks,
  NAV_HINT_KEYS,
  NAV_LABEL_KEYS,
  NAV_ROUTES,
  openKeysForPathname,
  selectedKeyForPathname,
  MENU_PRESETS,
} from '@/layouts/Navigation/navConfig';
import { EE_MOBILE_TABS, enterpriseMoreNavItems } from '@/layouts/Navigation/mobileNavConfig';
import en from '@/messages/en.json';

describe('job-first navigation', () => {
  it('puts everyday pages first, then Office, Analyze, Work and automate, Predict and Data', () => {
    const items = buildEnterpriseSidebarItems(true);
    const top = items.filter((i) => i.kind === 'link').map((i) => i.kind === 'link' && i.key);
    expect(top).toEqual(['chat', 'work', 'drive', 'dashboards', 'feed', 'channels']);
    const sections = items.filter((i) => i.kind === 'section').map((i) => i.kind === 'section' && [i.key, i.children.map((c) => c.key)]);
    expect(sections).toEqual([
      ['sec-office', ['docs', 'sheets', 'slides']],
      ['sec-work', ['company', 'apps', 'agent', 'alerts', 'agents']],
      ['sec-analyze', ['chart-designer', 'query-editor', 'notebooks']], // Maps is off by default (NEXT_PUBLIC_FEATURE_MAPS)
      ['sec-predict', ['models', 'ai-decisions']],
      ['sec-data', ['data', 'prepare', 'pipelines', 'semantic-layer', 'catalog']],
    ]);
    // One level of nesting at most: no groups inside sections.
    expect(items.some((i) => i.kind === 'group')).toBe(false);
    expect(openKeysForPathname('/models/123')).toEqual(['sec-predict']);
  });

  it('every page in the sidebar has a label, a route, a hint and is highlighted on its page', () => {
    const nav = (en as any).nav;
    for (const link of flattenNavLinks(buildEnterpriseSidebarItems(true))) {
      expect(nav[link.labelKey]).toBeTruthy();
      expect(NAV_ROUTES[link.key]).toBe(link.href);
      expect(nav[NAV_HINT_KEYS[link.key]]).toBeTruthy();
      expect(selectedKeyForPathname(link.href)).toBe(link.key);
    }
    expect(nav[NAV_LABEL_KEYS.chat]).toBe('Ask');
    expect(nav[NAV_LABEL_KEYS.feed]).toBe('Shared insights');
    expect(nav[NAV_LABEL_KEYS.knowledge]).toBe('Documents');
    expect(nav[NAV_LABEL_KEYS.data]).toBe('Connections');
    expect(nav[NAV_LABEL_KEYS['chart-designer']]).toBe('Charts');
    expect(nav[NAV_LABEL_KEYS.prepare]).toBe('Prepare');
    expect(nav[NAV_HINT_KEYS.chat]).toMatch(/AI analytics engine/);
  });

  it('folds builder sections for viewers and data plumbing for non-admins', () => {
    expect(defaultFoldedSections({ canBuild: false, canManageData: false })).toEqual(['sec-office', 'sec-analyze', 'sec-predict', 'sec-data']);
    expect(defaultFoldedSections({ canBuild: true, canManageData: false })).toEqual(['sec-data']);
    expect(defaultFoldedSections({ canBuild: true, canManageData: true })).toEqual([]);
  });

  it('keeps everyday order and only hides SKU-gated pages', () => {
    const raw = buildEnterpriseSidebarItems(true);
    const top = raw.filter((i) => i.kind === 'link').map((i) => i.kind === 'link' && i.key);
    expect(top).toEqual(['chat', 'work', 'drive', 'dashboards', 'feed', 'channels']);
    const hidden = filterSidebarItems(raw, { hasFeature: (f) => f !== 'alerts' && f !== 'catalog' && f !== 'agent' });
    const hiddenTop = hidden.filter((i) => i.kind === 'link').map((i) => i.kind === 'link' && i.key);
    // Channels are inside Ask: one entry, not two.
    expect(hiddenTop).toEqual(['chat', 'work', 'drive', 'dashboards', 'feed']);
    // Without Ask (no AI permission, or Ask turned off) they get their own entry.
    const noAsk = filterSidebarItems(raw, { hasPermission: (p) => p !== 'ai:use' });
    expect(noAsk.filter((i) => i.kind === 'link').map((i) => i.kind === 'link' && i.key)).toEqual(['work', 'drive', 'dashboards', 'feed', 'channels']);
    const askOff = filterSidebarItems(raw, { menu: { chat: 'off' } });
    expect(askOff.some((i) => i.kind === 'link' && i.key === 'channels')).toBe(true);
    expect(selectedKeyForPathname('/chat/channels/abc')).toBe('channels');
    expect(selectedKeyForPathname('/feed/channels')).toBe('channels');
    const work = hidden.find((i) => i.kind === 'section' && i.key === 'sec-work');
    expect(work && work.kind === 'section' ? work.children.map((c) => c.key) : []).toEqual(['apps']);
    const data = hidden.find((i) => i.kind === 'section' && i.key === 'sec-data');
    expect(data && data.kind === 'section' ? data.children.map((c) => c.key) : []).toEqual([
      'data',
      'prepare',
      'pipelines',
      'semantic-layer',
    ]);
    expect(selectedKeyForPathname('/drives')).toBe('drive');
  });

  it('mobile tabs follow the same order and More reaches every other page', () => {
    expect(EE_MOBILE_TABS.map((t) => t.key)).toEqual(['chat', 'feed', 'dashboards', 'data']);
    const reachable = new Set([...EE_MOBILE_TABS.map((t) => t.key), ...flattenNavLinks(enterpriseMoreNavItems()).map((l) => l.key)]);
    for (const link of flattenNavLinks(buildEnterpriseSidebarItems(true))) expect(reachable.has(link.key)).toBe(true);
  });

  it('builder pages wait behind "Show all tools" for people who are not builders (Balanced, the default)', () => {
    const access = { menu: {}, hasPermission: () => true, isAdmin: false, userId: 'u', roleIds: [] };
    const everyday = flattenNavLinks(filterSidebarItems(buildEnterpriseSidebarItems(true), { ...access, isBuilder: false })).map((l) => l.key);
    expect(everyday).toContain('chat');
    expect(everyday).toContain('docs');
    expect(everyday).not.toContain('query-editor');
    expect(everyday).not.toContain('data');
    const all = flattenNavLinks(filterSidebarItems(buildEnterpriseSidebarItems(true), { ...access, isBuilder: false, showAllTools: true })).map((l) => l.key);
    expect(all).toContain('query-editor');
    const builder = flattenNavLinks(filterSidebarItems(buildEnterpriseSidebarItems(true), { ...access, isBuilder: true })).map((l) => l.key);
    expect(builder).toContain('data');
  });

  it('admin-only pages stay hidden from everyone else, even with all tools shown', () => {
    const menu = MENU_PRESETS.essentials;
    const access = { menu, hasPermission: () => true, isAdmin: false, isBuilder: true, showAllTools: true, userId: 'u', roleIds: [] };
    expect(flattenNavLinks(filterSidebarItems(buildEnterpriseSidebarItems(true), access)).map((l) => l.key)).not.toContain('pipelines');
    expect(flattenNavLinks(filterSidebarItems(buildEnterpriseSidebarItems(true), { ...access, isAdmin: true })).map((l) => l.key)).toContain('pipelines');
  });

  it('every menu page has a level in every preset', () => {
    for (const preset of Object.values(MENU_PRESETS)) {
      expect(Object.keys(preset).sort()).toEqual(Object.keys(MENU_PRESETS.everything).sort());
    }
  });

  it('mobile More hides SKU-gated pages without changing remaining order', () => {
    const hidden = filterSidebarItems(enterpriseMoreNavItems(), {
      hasFeature: (f) => f !== 'alerts' && f !== 'catalog' && f !== 'agent',
    });
    expect(flattenNavLinks(hidden).map((l) => l.key)).toEqual([
      'channels',
      'work',
      'drive',
      'docs',
      'sheets',
      'slides',
      'chart-designer',
      'query-editor',
      'notebooks',
      'models',
      'ai-decisions',
      'apps',
      'prepare',
      'pipelines',
      'semantic-layer',
      'settings',
    ]);
  });
});

describe('organization menu', () => {
  const items = () => filterSidebarItems(buildEnterpriseSidebarItems(true), {});
  const keys = (list: ReturnType<typeof items>) => list.flatMap((i) => (i.kind === 'section' ? i.children.map((c) => c.key) : i.kind === 'link' ? [i.key] : []));

  it('hides what is switched off, from everyone', () => {
    const out = filterSidebarItems(buildEnterpriseSidebarItems(true), { menu: { agents: 'off' }, isAdmin: true });
    expect(keys(out)).not.toContain('agents');
  });

  it('shows admin-only items to admins alone', () => {
    const menu = { alerts: 'admins' } as const;
    expect(keys(filterSidebarItems(buildEnterpriseSidebarItems(true), { menu, isAdmin: true }))).toContain('alerts');
    expect(keys(filterSidebarItems(buildEnterpriseSidebarItems(true), { menu, isAdmin: false }))).not.toContain('alerts');
  });

  it('drops a section once all its items are off', () => {
    const out = filterSidebarItems(buildEnterpriseSidebarItems(true), { menu: { models: 'off', 'ai-decisions': 'off' } });
    expect(out.some((i) => i.kind === 'section' && i.key === 'sec-predict')).toBe(false);
  });
});
