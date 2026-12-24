'use client';

/**
 * Global ⌘K / Ctrl+K command palette — quick keyboard-first navigation to
 * top-level app sections, Settings sub-tabs, and recent projects.
 *
 * Mounted once in the dashboard layout (client/src/app/(dashboard)/layout.tsx)
 * so it's available from anywhere in the authenticated app.
 */

import { useMenuAudience, useOrgMenu } from '@/hooks/useOrgMenu';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/constants/permissions';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Bell, BookOpen, Code, Code2, CreditCard, Database, FileSearch, FileText, Folder, Key, Landmark, LayoutDashboard, Lightbulb, LineChart, Link2, Lock, Network, ScrollText, Search, Settings, Shield, ShieldCheck, Users, User, Wand2, Zap,
  CircleDot,
} from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { Dialog, DialogContent } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { notify as message } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { flattenNavLinks, buildEnterpriseSidebarItems, buildCommunitySidebarItems, linkAllowed, NAV_LABEL_KEYS } from '@/layouts/Navigation/navConfig';
import { isEnterpriseEdition as getIsEnterpriseEdition } from '@/utils/appPaths';
import { isAiFrontendEnabled } from '@/utils/aiAvailability';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useProjects } from '@/hooks/useProjects';
import { useDataSourceStore } from '@/stores/useDataSourceStore';
import { dataSourceKeys } from '@/hooks/dataSourceKeys';
import { useConversationStore } from '@/stores/useConversationStore';
import type { Project } from '@/types/project';
import { openRecorder } from '@/recorder/open';

const isEnterpriseEdition = getIsEnterpriseEdition();

// What each kind of search result is: its icon, and the sidebar word for it when it has no location.
const ASSET_ICONS: Record<string, React.ReactNode> = {
  dashboard: <LayoutDashboard />,
  chart: <LineChart />,
  metric: <LineChart />,
  table: <Database />,
  data_source: <Database />,
  library: <BookOpen />,
  recipe: <FileText />,
};
const ASSET_LABEL: Record<string, string> = {
  dashboard: NAV_LABEL_KEYS.dashboards,
  chart: NAV_LABEL_KEYS['chart-designer'],
  data_source: NAV_LABEL_KEYS.data,
  metric: NAV_LABEL_KEYS['semantic-layer'],
  recipe: NAV_LABEL_KEYS.prepare,
};

type PaletteGroup = 'ask' | 'assets' | 'nav' | 'settings' | 'projects';
type AssetHit = { type: string; id: string; name: string; context?: string | null; href: string };

interface PaletteItem {
  id: string;
  group: PaletteGroup;
  label: string;
  description?: string;
  icon: React.ReactNode;
  keywords?: string;
  onSelect: () => void;
}

const NAV_ICONS: Record<string, React.ReactNode> = {
  chat: <Wand2 />,
  dashboards: <LayoutDashboard />,
  // Match navIcons: not LayoutGrid (reads as Dashboards).
  feed: <Lightbulb />,
  'chart-designer': <LineChart />,
  'query-editor': <Code2 />,
  data: <Database />,
  knowledge: <FileSearch />,
  alerts: <Bell />,
  settings: <Settings />,
  billing: <CreditCard />,
};

/** Mirrors the tab list in client/src/app/(dashboard)/settings/page.tsx (NAV_GROUPS) —
 * kept as a static list here rather than importing that route module, so the palette
 * (mounted globally) doesn't pull the settings page's EE tab bundles into every page. */
const SETTINGS_TABS: Array<{ key: string; labelKey: string; icon: React.ReactNode; eeOnly?: boolean }> = [
  { key: 'profile', labelKey: 'tab_profile', icon: <User /> },
  { key: 'security', labelKey: 'tab_security', icon: <Lock />, eeOnly: true },
  { key: 'general', labelKey: 'tab_general', icon: <Settings /> },
  { key: 'project', labelKey: 'tab_project', icon: <Folder />, eeOnly: true },
  { key: 'organization', labelKey: 'tab_organization', icon: <Landmark />, eeOnly: true },
  { key: 'team', labelKey: 'tab_team', icon: <Users />, eeOnly: true },
  { key: 'roles', labelKey: 'tab_roles', icon: <Shield />, eeOnly: true },
  { key: 'usage', labelKey: 'tab_usage', icon: <LineChart /> },
  { key: 'billing-subscription', labelKey: 'tab_billing', icon: <CreditCard />, eeOnly: true },
  { key: 'license', labelKey: 'tab_license', icon: <ShieldCheck />, eeOnly: true },
  { key: 'integrations', labelKey: 'tab_integrations', icon: <Link2 />, eeOnly: true },
  { key: 'api-keys', labelKey: 'tab_api_keys', icon: <Key /> },
  { key: 'embed', labelKey: 'tab_embed', icon: <Code />, eeOnly: true },
  { key: 'audit', labelKey: 'tab_audit', icon: <ScrollText />, eeOnly: true },
  { key: 'agent-skills', labelKey: 'tab_agent_skills', icon: <Zap />, eeOnly: true },
  { key: 'agent-workflows', labelKey: 'tab_agent_workflows', icon: <Network />, eeOnly: true },
  { key: 'agent-capabilities', labelKey: 'tab_agent_capabilities', icon: <Shield />, eeOnly: true },
  { key: 'briefings', labelKey: 'tab_briefings', icon: <FileText />, eeOnly: true },
];

function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  // Works from text boxes too (Ask's box usually has focus). Only code editors keep the key:
  // Monaco's own chorded bindings use it (e.g. Ctrl+K Ctrl+S).
  if (el.closest('.monaco-editor')) return true;
  return false;
}

export const CommandPalette: React.FC = () => {
  const t = useTranslations('command_palette');
  const tNav = useTranslations('nav');
  const tSettings = useTranslations('settings');
  const router = useRouter();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Opened with ⌘J: the bar is for a question to Ask (pages and files still match as you type).
  const [askMode, setAskMode] = useState(false);
  const canAskRef = useRef(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  const currentOrganization = useOrganizationStore((s) => s.currentOrganization);
  const { currentProject, selectProject } = useProjectStore();
  const { projects } = useProjects(isEnterpriseEdition ? currentOrganization?.id : undefined);

  const showAiNav = isEnterpriseEdition && isAiFrontendEnabled();

  const close = useCallback(() => {
    setOpen(false);
    setAskMode(false);
  }, []);

  // Global ⌘K / Ctrl+K toggle — works from anywhere in the authenticated app.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === 'k') {
        if (isTypingTarget(document.activeElement)) return;
        e.preventDefault();
        setAskMode(false);
        setOpen((v) => !v);
        return;
      }
      // ⌘J asks Aicser everywhere. A page with its own assistant (Docs, Sheets, Notebooks, Prepare…) takes it
      // first; it handles the key on window, after this, so look once the event has gone round.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && key === 'j') {
        window.setTimeout(() => {
          if (e.defaultPrevented || !canAskRef.current) return;
          setAskMode(true);
          setOpen(true);
        }, 0);
      }
    };
    const onOpenRequest = () => setOpen(true); // the header's Search control
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('open-command-palette', onOpenRequest);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('open-command-palette', onOpenRequest);
    };
  }, []);

  // Beyond pages: the things people named (dashboards, charts, metrics, tables), from the catalog
  // search, which only returns what this person may open.
  const [assets, setAssets] = useState<AssetHit[]>([]);
  useEffect(() => {
    const q = query.trim();
    if (!open || !isEnterpriseEdition || q.length < 2) {
      setAssets([]);
      return;
    }
    let stale = false;
    const id = setTimeout(() => {
      fetchApi<{ items?: AssetHit[]; results?: AssetHit[] }>(`/api/catalog/assets?q=${encodeURIComponent(q)}&limit=8${currentProject?.id ? `&project_id=${currentProject.id}` : ''}`)
        .then((r) => { if (!stale) setAssets(r.items ?? r.results ?? []); })
        .catch(() => { if (!stale) setAssets([]); });
    }, 200);
    return () => {
      stale = true;
      clearTimeout(id);
    };
  }, [open, query, currentProject?.id]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const handleSelectProject = useCallback(
    (project: Project) => {
      message.loading({ content: t('switching_project'), key: 'palette-project-switch' });
      selectProject(project);
      useDataSourceStore.getState().select(null);
      void queryClient.invalidateQueries({ queryKey: dataSourceKeys.all });
      void useConversationStore.getState().loadConversations(String(project.id));
      message.success({ content: t('switched_project', { name: project.name }), key: 'palette-project-switch', duration: 2 });
    },
    [selectProject, queryClient, t]
  );

  const menu = useOrgMenu();
  const audience = useMenuAudience();
  const { hasPermission } = usePermissions();
  const items = useMemo<PaletteItem[]>(() => {
    const navItems: PaletteItem[] = flattenNavLinks(
      isEnterpriseEdition ? buildEnterpriseSidebarItems(showAiNav) : buildCommunitySidebarItems()
    ).filter((item) => linkAllowed(item.key, {
      menu,
      isAdmin: hasPermission(Permission.ORG_EDIT),
      userId: audience.userId,
      roleIds: audience.roleIds,
    })).map((item) => ({
      id: `nav-${item.key}`,
      group: 'nav' as const,
      label: tNav(item.labelKey),
      icon: NAV_ICONS[item.key] ?? <ArrowRight />,
      onSelect: () => router.push(item.href),
    }));

    if (linkAllowed('recordings', { menu, isAdmin: hasPermission(Permission.ORG_EDIT), userId: audience.userId, roleIds: audience.roleIds })) {
      navItems.push({
        id: 'action-record',
        group: 'nav',
        label: tNav('recordings'),
        icon: <CircleDot />,
        keywords: 'record screen video loom sop',
        onSelect: () => openRecorder(),
      });
    }

    const settingsItems: PaletteItem[] = SETTINGS_TABS.filter((tab) => !tab.eeOnly || isEnterpriseEdition).map(
      (tab) => ({
        id: `settings-${tab.key}`,
        group: 'settings' as const,
        label: tSettings(tab.labelKey),
        description: tNav('settings'),
        icon: tab.icon,
        keywords: 'settings',
        onSelect: () => router.push(`/settings?tab=${tab.key}`),
      })
    );

    const projectItems: PaletteItem[] = isEnterpriseEdition
      ? (projects ?? []).map((project) => ({
          id: `project-${project.id}`,
          group: 'projects' as const,
          label: project.name,
          description: String(project.id) === String(currentProject?.id) ? t('current_project') : undefined,
          icon: <Folder style={project.color ? { color: project.color } : undefined} />,
          keywords: 'project switch',
          onSelect: () => handleSelectProject(project),
        }))
      : [];

    return [...navItems, ...settingsItems, ...projectItems];
  }, [showAiNav, tNav, tSettings, router, projects, currentProject?.id, t, handleSelectProject, menu, hasPermission, audience.userId, audience.roleIds]);

  const canAsk = showAiNav && linkAllowed('chat', { menu, isAdmin: hasPermission(Permission.ORG_EDIT), userId: audience.userId, roleIds: audience.roleIds });
  useEffect(() => {
    canAskRef.current = canAsk;
  }, [canAsk]);
  const filteredItems = useMemo(() => {
    const raw = query.trim();
    const q = raw.toLowerCase();
    if (!q) return items;
    // Typing a question turns the palette into a command bar: the first row hands it to Ask.
    const ask: PaletteItem[] = canAsk && raw.length >= 3
      ? [{
          id: 'ask-aicser',
          group: 'ask' as const,
          label: t('ask_query', { query: raw.length > 80 ? `${raw.slice(0, 80)}…` : raw }),
          icon: <Wand2 />,
          onSelect: () => router.push(`/chat?prompt=${encodeURIComponent(raw)}`),
        }]
      : [];
    const found: PaletteItem[] = assets.map((a) => ({
      id: `asset-${a.type}-${a.id}`,
      group: 'assets' as const,
      label: a.name,
      description: a.context || tNav(ASSET_LABEL[a.type] ?? 'data'),
      icon: ASSET_ICONS[a.type] ?? <FileText />,
      onSelect: () => router.push(a.href),
    }));
    const matches = items.filter((item) => {
      const hay = [item.label, item.description, item.keywords].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
    // An exact page/asset match stays first; otherwise Ask leads.
    // Opened with ⌘J the question leads; otherwise an exact page/asset match does.
    const exact = !askMode && (found.length > 0 || matches.some((m) => m.label.toLowerCase() === q));
    return exact ? [...found, ...matches, ...ask] : [...ask, ...found, ...matches];
  }, [items, query, assets, router, tNav, t, canAsk, askMode]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const activate = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) return;
      item.onSelect();
      close();
    },
    [close]
  );

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, filteredItems.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      activate(filteredItems[activeIndex]);
    }
  };

  const groupLabel = (group: PaletteGroup) =>
    group === 'ask' ? t('group_ask') : group === 'assets' ? t('group_assets') : group === 'nav' ? t('group_navigate') : group === 'settings' ? t('group_settings') : t('group_projects');

  let renderedGroup: PaletteGroup | null = null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent showCloseButton={false} className="command-palette-modal sm:max-w-xl p-0 gap-0">
      <div className="flex items-center gap-2" style={{ padding: '12px 16px', borderBottom: '1px solid var(--ant-color-border-secondary)' }}>
        <Search className="size-4 text-muted-foreground" />
        <Input
          autoFocus
          className="border-0"
          placeholder={askMode ? t('ask_placeholder') : t('placeholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKeyDown}
        />
      </div>
      <div ref={listRef} style={{ maxHeight: 420, overflowY: 'auto', padding: '8px 0' }}>
        {filteredItems.length === 0 ? (
          <Empty description={t('no_results')} />
        ) : (
          filteredItems.map((item, index) => {
            const showHeader = renderedGroup !== item.group;
            renderedGroup = item.group;
            const isActive = index === activeIndex;
            return (
              <React.Fragment key={item.id}>
                {showHeader && (
                  <div
                    style={{
                      padding: '6px 16px',
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: 0.4,
                      color: 'var(--ant-color-text-tertiary)',
                    }}
                  >
                    {groupLabel(item.group)}
                  </div>
                )}
                <div
                  data-active={isActive}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => activate(item)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 16px',
                    cursor: 'pointer',
                    background: isActive ? 'var(--ant-color-primary-bg)' : 'transparent',
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: 20,
                      color: isActive ? 'var(--ant-color-primary)' : 'var(--ant-color-text-secondary)',
                      flexShrink: 0,
                    }}
                  >
                    {item.icon}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="block truncate">{item.label}</span>
                  </span>
                  {item.description && (
                    <Badge variant="outline" className="shrink-0">{item.description}</Badge>
                  )}
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          padding: '8px 16px',
          borderTop: '1px solid var(--ant-color-border-secondary)',
          fontSize: 12,
          color: 'var(--ant-color-text-tertiary)',
        }}
      >
        <span>↑↓ {t('hint_navigate')}</span>
        <span>↵ {t('hint_select')}</span>
        <span>esc {t('hint_close')}</span>
      </div>
      </DialogContent>
    </Dialog>
  );
};

export default CommandPalette;
