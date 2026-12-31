/** Route → the sidebar section holding it, so the section opens on that page. */
export const ROUTE_OPEN_KEYS: Record<string, string[]> = {
  '/query-editor': ['sec-analyze'],
  '/notebooks': ['sec-files'],
  '/spatial': ['sec-files'],
  '/models': ['sec-analyze'],
  '/ai-decisions': ['sec-analyze'],
  '/data': ['sec-data'],
  '/knowledge': ['sec-data'],
  '/warehouse': ['sec-data'],
  '/lakehouse': ['sec-data'],
  '/pipelines': ['sec-data'],
  '/prepare': ['sec-data'],
  '/chart-designer': ['sec-analyze'],
  '/catalog': ['sec-data'],
  '/semantic-layer': ['sec-data'],
  '/master-data': ['sec-data'],
  '/apps': ['sec-automate'],
  '/agent': ['sec-automate'],
  '/agents': ['sec-automate'],
  '/alerts': ['sec-automate'],
  '/drive': ['sec-files'],
  '/dashboards': ['sec-analyze'],
};

export const NAV_ROUTES: Record<string, string> = {
  chat: '/chat',
  agent: '/agent',
  workflows: '/agent?tab=schedules',
  agents: '/agents',
  company: '/company',
  dashboards: '/dashboards',
  feed: '/feed',
  channels: '/chat/channels',
  work: '/my-work',
  'chart-designer': '/chart-designer',
  'query-editor': '/query-editor',
  notebooks: '/notebooks',
  sheets: '/sheets',
  docs: '/docs',
  slides: '/slides',
  board: '/board',
  spatial: '/spatial',
  warehouse: '/lakehouse',
  models: '/models',
  data: '/data',
  apps: '/apps',
  drive: '/drive',
  drives: '/drives',
  knowledge: '/knowledge',
  'ai-decisions': '/ai-decisions',
  alerts: '/alerts',
  pipelines: '/pipelines',
  prepare: '/prepare',
  catalog: '/catalog',
  'semantic-layer': '/semantic-layer',
  settings: '/settings',
  billing: '/settings?tab=billing-subscription',
};

/**
 * Single source of truth for nav-item display labels (keys into the `nav` i18n namespace).
 * Shared by the sidebar (Navigation.tsx) and the header's page crumb (HeaderPageCrumb) so labels never drift apart.
 */
export const NAV_LABEL_KEYS: Record<string, string> = {
  chat: 'ai_engine',
  agent: 'agent_tasks',
  workflows: 'workflows',
  agents: 'ai_agents',
  company: 'company',
  feed: 'feed',
  channels: 'channels',
  work: 'my_work',
  dashboards: 'dashboard_studio',
  'chart-designer': 'chart_designer',
  alerts: 'alerts',
  drive: 'drive',
  'sec-home': 'cat_home',
  'sec-ask': 'cat_ask',
  'sec-analyze': 'cat_analyze',
  'sec-files': 'cat_files',
  'sec-automate': 'cat_automate',
  'sec-apps': 'cat_apps',
  'query-editor': 'query',
  notebooks: 'notebooks',
  sheets: 'sheets',
  docs: 'docs',
  slides: 'slides',
  board: 'board',
  spatial: 'spatial',
  models: 'predict',
  'ai-decisions': 'ai_decisions',
  'sec-data': 'cat_data',
  data: 'connect',
  apps: 'mini_systems',
  drives: 'drives',
  knowledge: 'knowledge_libraries',
  warehouse: 'warehouse',
  pipelines: 'pipelines',
  prepare: 'prepare',
  catalog: 'manage',
  'semantic-layer': 'semantic_layer',
  settings: 'settings',
  billing: 'billing',
};

/** Nav key → its section, for breadcrumb trails (Predict & decide > Prediction models).
 * Everyday pages (Ask, Shared insights, Dashboards…) have no section and no crumb trail. */
export const NAV_PARENT_GROUP: Record<string, string> = {
  'chart-designer': 'sec-analyze',
  'query-editor': 'sec-analyze',
  notebooks: 'sec-files',
  spatial: 'sec-files',
  models: 'sec-analyze',
  'ai-decisions': 'sec-analyze',
  apps: 'sec-automate',
  agent: 'sec-automate',
  workflows: 'sec-automate',
  agents: 'sec-automate',
  alerts: 'sec-automate',
  data: 'sec-data',
  knowledge: 'sec-data',
  warehouse: 'sec-data',
  pipelines: 'sec-data',
  prepare: 'sec-data',
  catalog: 'sec-data',
  'semantic-layer': 'sec-data',
};

/** One-line hover hints: what each page is for, in plain words (technical names kept
 * findable for power users, e.g. "AI analytics engine", "formerly Query Editor"). */
export const NAV_HINT_KEYS: Record<string, string> = {
  chat: 'hint_ask',
  agent: 'hint_agent',
  workflows: 'hint_workflows',
  agents: 'hint_agents',
  company: 'hint_company',
  feed: 'hint_feed',
  channels: 'hint_channels',
  work: 'hint_my_work',
  dashboards: 'hint_dashboards',
  'chart-designer': 'hint_chart_library',
  alerts: 'hint_alerts',
  'query-editor': 'hint_sql_editor',
  notebooks: 'hint_notebooks',
  sheets: 'hint_sheets',
  docs: 'hint_docs',
  slides: 'hint_slides',
  board: 'hint_board',
  spatial: 'hint_maps',
  models: 'hint_models',
  'ai-decisions': 'hint_ai_decisions',
  data: 'hint_data_sources',
  apps: 'hint_apps',
  drive: 'hint_drive',
  drives: 'hint_drives',
  knowledge: 'hint_documents',
  warehouse: 'hint_warehouse',
  pipelines: 'hint_pipelines',
  prepare: 'hint_prepare',
  catalog: 'hint_catalog',
  'semantic-layer': 'hint_semantic_layer',
  'sec-home': 'hint_home',
  'sec-ask': 'hint_ask_home',
  'sec-analyze': 'hint_analyze',
  'sec-files': 'hint_files',
  'sec-data': 'hint_my_data',
  'sec-automate': 'hint_automate',
  'sec-apps': 'hint_apps',
};

export interface NavLinkDef {
  key: string;
  labelKey: string;
  href: string;
}

export interface NavGroupDef {
  key: string;
  labelKey: string;
  children: NavLinkDef[];
}

/** Sidebar entries. A section is a small, foldable heading over a short flat list — one
 * level of nesting at most, so every page is one click away once its section is open. */
export type NavItemDef =
  | { kind: 'link'; key: string; labelKey: string; href: string }
  | { kind: 'group'; key: string; labelKey: string; children: NavLinkDef[] }
  | { kind: 'section'; key: string; labelKey: string; children: NavLinkDef[] }
  | { kind: 'divider' };

export function flattenNavLinks(items: NavItemDef[]): NavLinkDef[] {
  const links: NavLinkDef[] = [];
  for (const item of items) {
    if (item.kind === 'link') {
      links.push({ key: item.key, labelKey: item.labelKey, href: item.href });
    } else if (item.kind === 'group' || item.kind === 'section') {
      links.push(...item.children);
    }
  }
  return links;
}

/** Maps (/spatial) is switched off until it's ready; NEXT_PUBLIC_FEATURE_MAPS=true brings it back. */
export const MAPS_ENABLED = process.env.NEXT_PUBLIC_FEATURE_MAPS === 'true';
const fileTools = (): string[] => ['notebooks', ...(MAPS_ENABLED ? ['spatial'] : [])];

const link = (key: string): NavLinkDef => ({ key, labelKey: NAV_LABEL_KEYS[key], href: NAV_ROUTES[key] });
const top = (key: string): NavItemDef => ({ kind: 'link', key, labelKey: NAV_LABEL_KEYS[key], href: NAV_ROUTES[key] });
const section = (key: string, children: string[]): NavItemDef => ({
  kind: 'section', key, labelKey: NAV_LABEL_KEYS[key], children: children.map(link),
});

export function buildEnterpriseSidebarItems(showAiNav: boolean): NavItemDef[] {
  // Everyday pages on their own first (Ask, My work, Company, Shared insights; no heading over them), then four homes
  // and Settings in the footer (docs/STRATEGY.md in the desktop repo): Analyze (answers: dashboards, charts, queries, predictions), Files (Drive, with Docs, Sheets, Slides and
  // Board inside, and notebooks), Data (connect, prepare, manage) and Automate (the AI team, workflows and mini
  // systems). Pages hosted as a tab keep an entry of their own only for people without the host (NAV_HOSTS).
  return [
    ...[...(showAiNav ? ['chat'] : []), 'work', ...(showAiNav ? ['company'] : []), 'feed', 'channels'].map(top),
    section('sec-analyze', ['dashboards', 'chart-designer', 'query-editor', 'models', ...(showAiNav ? ['ai-decisions'] : [])]),
    section('sec-files', ['drive', ...fileTools()]),
    section('sec-data', ['data', 'prepare', 'pipelines', 'semantic-layer', 'catalog']),
    section('sec-automate', [...(showAiNav ? ['agent', 'workflows'] : []), 'alerts', ...(showAiNav ? ['agents'] : []), 'apps']),
  ];
}

export type NavAccess = {
  hasFeature?: (feature: string) => boolean;
  hasPermission?: (permission: string) => boolean;
  /** What the organization chose to show: settings › Menu. */
  menu?: Record<string, string>;
  isAdmin?: boolean;
  /** Holds one of the organization's builder roles (Settings › Menu). Undefined until known, which hides nothing. */
  isBuilder?: boolean;
  /** Asked to see every tool their role allows ("Show all tools"), builder pages included. */
  showAllTools?: boolean;
  /** Leads a department (its head or its project's owner): Company opens on their departments. Undefined until known,
   * which doesn't hide it yet. */
  companyLead?: boolean;
  /** Set once members have loaded. Missing means "don't hide member- or group-limited pages yet". */
  userId?: string;
  roleIds?: string[];
};

/**
 * Settings › Menu presets: who sees each page in their menu (access itself stays with roles and the plan).
 *  - everyday people: ask, find, read, share; builders: analyse, model, manage data; admins: run the organization.
 *  - People who aren't builders reach builder pages with "Show all tools" when their role allows them.
 * Balanced is what an organization gets until it chooses.
 */
export type MenuPreset = 'essentials' | 'balanced' | 'everything';
const ANALYZE_KEYS = ['chart-designer', 'query-editor', 'notebooks', 'spatial'];
const PREDICT_KEYS = ['models', 'ai-decisions'];
const DATA_KEYS = ['data', 'prepare', 'pipelines', 'semantic-layer', 'catalog'];
const levels = (level: string, keys: string[]) => Object.fromEntries(keys.map((k) => [k, level]));
export const MENU_PRESETS: Record<MenuPreset, Record<string, string>> = {
  // Office (Docs, Sheets, Slides) is everyone's in every preset: writing and sharing is everyday work.
  essentials: {
    ...levels('everyone', ['chat', 'work', 'drive', 'dashboards', 'feed', 'docs', 'sheets', 'slides', 'board']),
    ...levels('builders', ['apps', 'agent', 'workflows', 'alerts', 'agents', 'recordings', ...ANALYZE_KEYS, ...PREDICT_KEYS]),
    ...levels('admins', DATA_KEYS),
  },
  balanced: {
    ...levels('everyone', ['chat', 'work', 'drive', 'dashboards', 'feed', 'docs', 'sheets', 'slides', 'board', 'apps', 'agent', 'workflows', 'alerts', 'agents', 'recordings']),
    ...levels('builders', [...ANALYZE_KEYS, ...PREDICT_KEYS, ...DATA_KEYS]),
  },
  everything: levels('everyone', ['chat', 'work', 'drive', 'dashboards', 'feed', 'docs', 'sheets', 'slides', 'board', 'apps', 'agent', 'workflows', 'alerts',
    'agents', 'recordings', ...ANALYZE_KEYS, ...PREDICT_KEYS, ...DATA_KEYS]),
};
export const MENU_DEFAULT_PRESET: MenuPreset = 'balanced';

/** The level a page has: what the organization chose, else the default preset's. */
export function menuLevelOf(key: string, menu: Record<string, string> | undefined): string | undefined {
  if (!menu) return undefined;
  return menu[key] ?? MENU_PRESETS[MENU_DEFAULT_PRESET][key];
}

function menuLevelAllows(level: string | undefined, access: NavAccess): boolean {
  if (!level || level === 'everyone') return true;
  if (level === 'off') return false;
  if (level === 'admins') return Boolean(access.isAdmin);
  // Builders see it; everyone else once they ask for all tools. Unknown yet: not hidden.
  if (level === 'builders') return access.isBuilder !== false || Boolean(access.isAdmin) || Boolean(access.showAllTools);
  const cut = level.indexOf(':');
  if (cut < 0) return true;
  const kind = level.slice(0, cut);
  const ids = level.slice(cut + 1).split(',').filter(Boolean);
  // Admins keep a way in, so limiting a page to one group doesn't lock the person who set it.
  if (access.isAdmin) return true;
  if (kind === 'members') {
    if (!access.userId) return true;
    return ids.includes(access.userId);
  }
  if (kind === 'roles') {
    if (!access.roleIds) return true;
    return access.roleIds.some((id) => ids.includes(id));
  }
  return true;
}

/** Sidebar key → plan feature that must be on. Everyday Analyze items stay ungated. */
export const NAV_FEATURE_GATE: Record<string, string> = {
  agent: 'agent',
  workflows: 'agent',
  agents: 'agent',
  company: 'agent',
  alerts: 'alerts',
  catalog: 'catalog',
  warehouse: 'lakehouse',
  pipelines: 'lakehouse',
  models: 'ml_models',
  'ai-decisions': 'ai_decisions',
  apps: 'platform',
  work: 'platform',
  drives: 'channel_pack',
};

/** Sidebar key → RBAC code. Applied only after permissions have loaded. */
export const NAV_PERMISSION_GATE: Record<string, string> = {
  // Viewers talk to agents shared with them; Ask and Automations need their own rights.
  chat: 'ai:use',
  agent: 'agent:use',
  workflows: 'agent:use',
  alerts: 'alert:view',
  catalog: 'catalog:view',
  // Owners and admins; a department's head or project owner opens it too (NavAccess.companyLead).
  company: 'company:view',
};

export function linkAllowed(key: string, access?: NavAccess): boolean {
  if (!access) return true;
  if (!menuLevelAllows(menuLevelOf(key, access.menu), access)) return false;
  const feature = NAV_FEATURE_GATE[key];
  if (feature && access.hasFeature && !access.hasFeature(feature)) return false;
  const perm = NAV_PERMISSION_GATE[key];
  if (perm && access.hasPermission && !access.hasPermission(perm) && !(key === 'company' && access.companyLead !== false)) return false;
  return true;
}

function collapseNavDividers(items: NavItemDef[]): NavItemDef[] {
  const out: NavItemDef[] = [];
  for (const item of items) {
    if (item.kind === 'divider') {
      if (!out.length || out[out.length - 1].kind === 'divider') continue;
      out.push(item);
      continue;
    }
    out.push(item);
  }
  if (out.length && out[out.length - 1].kind === 'divider') out.pop();
  return out;
}

/**
 * Channels and direct messages live inside Ask (its conversation list). They get their own entry only for people
 * who don't have Ask (no AI permission, AI off, or Ask turned off in Settings › Menu), so nothing is listed twice.
 */
export function channelsInsideAsk(items: NavItemDef[]): boolean {
  return listedKeys(items).has('chat');
}

/** Alerts are listed (and filtered) inside Automations; the page opens from there. Its own entry is for people who
 * can't open Automations (no AI plan or permission), so nothing is listed twice. */
/**
 * Pages that open as a tab of another page (their host). Each gets its own entry only for people whose menu
 * doesn't list the host, so nothing is listed twice: alerts and assistants live in the AI team, pipelines in
 * Prepare, semantic models in the Catalog (Metrics), AI decisions in Predictions.
 */
/** AI team tabs that are Workflows in the sidebar (what runs on its own), as the AI team page splits them. */
export const WORKFLOW_TABS = ['schedules', 'history', 'saved', 'results', 'answers'];

export const NAV_HOSTS: Record<string, string> = {
  alerts: 'workflows',
  agents: 'agent',
  pipelines: 'prepare',
  'semantic-layer': 'catalog',
  'ai-decisions': 'models',
};

function listedKeys(items: NavItemDef[]): Set<string> {
  const keys = new Set<string>();
  for (const i of items) {
    if (i.kind === 'link') keys.add(i.key);
    if (i.kind === 'section') i.children.forEach((c) => keys.add(c.key));
  }
  return keys;
}

/** The entry to highlight for a page: its host when the page has no entry of its own. */
export function hostedSelectedKey(selectedKey: string, items: NavItemDef[]): string {
  const host = NAV_HOSTS[selectedKey];
  const listed = listedKeys(items);
  return host && !listed.has(selectedKey) && listed.has(host) ? host : selectedKey;
}

export function alertsInsideAutomations(items: NavItemDef[]): boolean {
  return listedKeys(items).has('agent');
}

/** Hide SKU/role-gated pages without changing everyday order. */
export function filterSidebarItems(items: NavItemDef[], access?: NavAccess): NavItemDef[] {
  const out: NavItemDef[] = [];
  for (const item of items) {
    if (item.kind === 'divider') {
      out.push(item);
      continue;
    }
    if (item.kind === 'link') {
      if (linkAllowed(item.key, access)) out.push(item);
      continue;
    }
    const children = item.children.filter((child) => linkAllowed(child.key, access));
    if (children.length) out.push({ ...item, children });
  }
  let merged = channelsInsideAsk(out)
    ? out
        .filter((i) => !(i.kind === 'link' && i.key === 'channels'))
        .map((i) => (i.kind === 'section' ? { ...i, children: i.children.filter((c) => c.key !== 'channels') } : i))
    : out;
  const listed = listedKeys(merged);
  const hosted = (key: string) => Boolean(NAV_HOSTS[key]) && listed.has(NAV_HOSTS[key]);
  merged = merged
    .filter((i) => !(i.kind === 'link' && hosted(i.key)))
    .map((i) => (i.kind === 'section' ? { ...i, children: i.children.filter((c) => !hosted(c.key)) } : i))
    .filter((i) => i.kind !== 'section' || i.children.length > 0);
  return collapseNavDividers(merged);
}

export function buildCommunitySidebarItems(): NavItemDef[] {
  return [
    top('feed'),
    section('sec-analyze', ['dashboards', 'chart-designer', 'query-editor']),
    section('sec-files', ['drive', ...fileTools()]),
    section('sec-data', ['data', 'prepare']),
  ];
}

/** Sections folded when someone first opens the app: builder tools for people who only
 * view, data plumbing for everyone but those who connect data or run the organization.
 * Their own folding choices then win (remembered per browser). */
export function defaultFoldedSections(access: { canBuild: boolean; canManageData: boolean }): string[] {
  // Data plumbing stays folded for people who don't connect data; every other home starts open.
  return [...(access.canManageData ? [] : ['sec-data'])];
}

export function openKeysForPathname(pathname: string | null): string[] {
  if (!pathname) return [];
  for (const [prefix, keys] of Object.entries(ROUTE_OPEN_KEYS)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return keys;
    }
  }
  if (pathname.includes('/semantic')) return ['sec-data'];
  return [];
}

export function selectedKeyForPathname(pathname: string | null, search?: string | null): string {
  if (!pathname) return '';
  if (pathname.startsWith('/chat/channels') || pathname.startsWith('/feed/channels')) return 'channels';
  if (pathname === '/chat' || pathname === '/ai-search' || pathname === '/ai-analytics') return 'chat';
  if (pathname === '/agents' || pathname.startsWith('/agents/')) return 'agents';
  if (pathname === '/prepare' && search && new URLSearchParams(search).get('tab') === 'pipelines') return 'pipelines';
  if (pathname === '/catalog' && search && new URLSearchParams(search).get('view') === 'metrics') return 'semantic-layer';
  if (pathname === '/agent' && search && new URLSearchParams(search).get('tab') === 'assistants') return 'agents';
  if (pathname === '/agent' && search && WORKFLOW_TABS.includes(new URLSearchParams(search).get('tab') ?? '')) return 'workflows';
  if (pathname === '/models' && search && new URLSearchParams(search).get('tab') === 'decisions') return 'ai-decisions';
  if (pathname === '/company') return 'company';
  if (pathname === '/agent' || pathname.startsWith('/agent/')) return 'agent';
  if (pathname === '/data') return 'data';
  if (pathname === '/knowledge') return 'data';
  if (pathname === '/ai-decisions' || pathname.startsWith('/ai-decisions/')) return 'ai-decisions';
  if (pathname.startsWith('/settings')) {
    const tab = search ? new URLSearchParams(search).get('tab') : null;
    return tab === 'billing-subscription' ? 'billing' : 'settings';
  }
  if (pathname.startsWith('/feed')) return 'feed';
  if (pathname === '/my-work') return 'work';
  if (pathname === '/query-editor') return 'query-editor';
  if (pathname === '/dashboards') return 'dashboards';
  if (pathname === '/chart-designer') return 'chart-designer';
  if (pathname.startsWith('/pipelines')) return 'pipelines';
  if (pathname === '/lakehouse' || pathname.startsWith('/lakehouse/')) return 'warehouse';
  if (pathname === '/warehouse' || pathname.startsWith('/warehouse/')) return 'warehouse';
  if (pathname.startsWith('/catalog')) return 'catalog';
  if (pathname === '/semantic-layer' || pathname.startsWith('/semantic-layer/')) return 'semantic-layer';
  if (pathname === '/alerts') return 'alerts';
  // Docs, Sheets, Slides, Board and Capture open from Drive.
  for (const prefix of ['/docs', '/sheets', '/slides', '/board', '/capture'])
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return 'drive';
  // Syncing to a drive is part of the Drive.
  if (pathname === '/drive' || pathname.startsWith('/drive/') || pathname === '/drives') return 'drive';
  // Pages added later were missing here, so the sidebar highlighted nothing on them.
  for (const key of ['notebooks', 'spatial', 'warehouse', 'models', 'dashboards', 'prepare', 'apps'] as const) {
    if (pathname === NAV_ROUTES[key] || pathname.startsWith(`${NAV_ROUTES[key]}/`)) return key;
  }
  return '';
}
