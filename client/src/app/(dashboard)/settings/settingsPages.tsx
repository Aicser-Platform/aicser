/**
 * How Settings is organised: by whose settings they are (me, this project, the organization), then AI, sharing, governance and billing; a page holding several settings shows them as tabs.
 * `?tab=` always names one setting, so every old link keeps working.
 */
import React from 'react';
import {
  BadgeCheck,
  Bot,
  Building2,
  CreditCard,
  FolderKanban,
  Code2,
  Link,
  Puzzle,
  ShieldCheck,
  Users,
  User, Globe, CalendarDays } from 'lucide-react';

/** In a trial workspace (Try Aicser): what a visitor can use. Running an organization (team, audit, billing,
 * integrations, governance) comes once they keep the workspace. */
export const TRIAL_SETTINGS_KEYS = new Set(['profile', 'general', 'notifications', 'ai-memory', 'project']);

export interface SettingsPageDef {
  id: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  /** Settings shown on this page; two or more become tabs. `?tab=` names one of them, so old links stay valid. */
  keys: string[];
}

export const SETTINGS_SECTIONS: { id: string; label: string; pages: SettingsPageDef[] }[] = [
  {
    id: 'account',
    label: 'Me',
    pages: [
      { id: 'profile', label: 'Profile', description: 'Name, avatar, language, timezone and formats', icon: <User />, keys: ['profile', 'general'] },
      { id: 'notifications', label: 'Notifications', description: 'What reaches you, and where. Security and billing messages may still be sent when required.', keys: ['notifications'] },
      { id: 'calendar', label: 'Mail and calendar', description: 'Your own mailbox and calendar, busy times and booking link', icon: <CalendarDays />, keys: ['calendar'] },
      { id: 'security', label: 'Security', keys: ['security'] },
      { id: 'ai-memory', label: 'AI memory', keys: ['ai-memory'] },
      { id: 'personal-license', label: 'Aicser Personal', keys: ['personal-license'] },
    ],
  },
  {
    id: 'project',
    label: 'Project',
    pages: [
      { id: 'project', label: 'Project', icon: <FolderKanban />, keys: ['project', 'releases'] },
    ],
  },
  {
    id: 'organization',
    label: 'Organization',
    pages: [
      { id: 'organization', label: 'Organization', description: 'Name, branding, menu and license', icon: <Building2 />, keys: ['organization', 'branding', 'menu', 'license'] },
      { id: 'team', label: 'Team', description: 'Members, roles, ownership, sign-in rules and directory sync', icon: <Users />, keys: ['team', 'roles', 'sign-in', 'private-projects', 'identity'] },
      { id: 'domains', label: 'Domains', description: 'Your own addresses for shops, pages and forms, and mail as your domain', icon: <Globe />, keys: ['domains'] },
      { id: 'adoption', label: 'Adoption', keys: ['adoption'] },
      { id: 'lakehouse', label: 'Lakehouse', keys: ['lakehouse'] },
    ],
  },
  {
    id: 'ai',
    label: 'AI',
    pages: [
      { id: 'ai-rules', label: 'AI setup', description: 'Providers and models, and how AI answers', icon: <Bot />, keys: ['ai-providers', 'answer-style', 'ai-decision-layer'] },
      { id: 'agents', label: 'Assistants and devices', keys: ['agent-rules'] },
      { id: 'ai-oversight', label: 'AI quality', keys: ['ai-quality'] },
    ],
  },
  {
    id: 'sharing',
    label: 'Connect',
    pages: [
      // Each outside service set up once for the organization (Slack, Teams, Google, Microsoft…): channels, Drive sync,
      // mail and Ask reuse it. People connect their own app accounts in Data › Accounts.
      { id: 'integrations', label: 'Connected services', description: 'Slack, Teams, Google, Microsoft and email for everyone, and what each may read or send', icon: <Link />, keys: ['integrations'] },
      // Everything that adds to Aicser, one catalog: plug-ins (visuals, connectors), skill packs, outside tools (MCP).
      { id: 'extensions', label: 'Extensions', description: 'Plug-ins, skill packs and outside tools (MCP)', icon: <Puzzle />, keys: ['plugins', 'agent-skills', 'agent-mcp'] },
      // Building on Aicser: API keys (also for the CLI and MCP clients such as Claude or ChatGPT) and embedding.
      { id: 'developers', label: 'Developers', description: 'API keys, embedding, and using Aicser from MCP clients', icon: <Code2 />, keys: ['api-keys', 'embed'] },
    ],
  },
  {
    id: 'governance',
    label: 'Security and compliance',
    pages: [
      // One place for each question: what needs a person's sign-off; who and what can reach the data; what happened.
      { id: 'approvals', label: 'Approvals', description: 'What AI may do on its own, and what may be published outside. Requests wait in My work.', icon: <BadgeCheck />, keys: ['agent-capabilities', 'publishing'] },
      { id: 'access', label: 'Data access', description: 'Who has access, row and column rules, partner shares, privacy requests and residency', icon: <ShieldCheck />, keys: ['access-review', 'access-overview', 'data-shares', 'privacy', 'ai-residency'] },
      { id: 'audit', label: 'Audit log', keys: ['audit'] },
    ],
  },
  {
    id: 'billing',
    label: 'Billing',
    pages: [
      { id: 'usage', label: 'Usage and billing', description: 'Usage, plan, invoices, spend and budgets', icon: <CreditCard />, keys: ['usage', 'billing-subscription', 'agent-budget', 'partners'] },
    ],
  },
];

/** Settings that moved out of Settings: their old links land on the new place. */
export const MOVED_TABS: Record<string, string> = {
  briefings: '/agent?tab=schedules',
  'ai-audit-log': '/settings?tab=ai-quality',
};

/** A setting as the page knows it (already filtered to what this person may open, and translated). */
export interface SettingsItemLike {
  key: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
}

export interface SettingsPage<T extends SettingsItemLike> {
  id: string;
  items: T[];
  label: string;
  description?: string;
  icon?: React.ReactNode;
}

/** The sidebar: groups of pages holding the visible settings. A page with one setting takes its name;
 * a setting no page lists still shows, under Project. */
export function groupSettingsPages<T extends SettingsItemLike>(
  visible: T[],
  tr: (key: string, fallback: string) => string = (_k, f) => f,
): { id: string; label: string; pages: SettingsPage<T>[] }[] {
  const byKey = new Map(visible.map((item) => [item.key, item]));
  const placed = new Set<string>();
  const groups = SETTINGS_SECTIONS.map((section) => ({
    id: section.id,
    label: tr(`group_${section.id}`, section.label),
    pages: section.pages.flatMap((page): SettingsPage<T>[] => {
      const items = page.keys.flatMap((key) => {
        const item = byKey.get(key);
        if (!item) return [];
        placed.add(key);
        return [item];
      });
      if (!items.length) return [];
      const single = items.length === 1 ? items[0] : null;
      return [{
        id: page.id,
        items,
        label: single ? single.label : tr(`page_${page.id}_label`, page.label),
        description: single ? single.description : page.description ? tr(`page_${page.id}_desc`, page.description) : undefined,
        icon: single ? single.icon : page.icon,
      }];
    }),
  }));
  for (const item of visible.filter((i) => !placed.has(i.key))) {
    groups[1].pages.push({ id: item.key, items: [item], label: item.label, description: item.description, icon: item.icon });
  }
  return groups.filter((group) => group.pages.length > 0);
}
