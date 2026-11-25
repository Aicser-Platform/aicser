'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Segmented } from '@/components/aicser-ui/segmented';
import { notify } from '@/lib/ui/notify';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useOrganizationMembers } from '@/hooks/useOrganizationMembers';
import { buildEnterpriseSidebarItems, filterSidebarItems, type NavItemDef } from '@/layouts/Navigation/navConfig';
import { useSubscriptionStore } from '@/stores/useSubscriptionStore';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useRoleStore } from '@/stores/useRoleStore';
import { ORG_MENU_KEY, useOrgMenu, type MenuLevel, type OrgMenu } from '@/hooks/useOrgMenu';
import { fetchApi } from '@/utils/api';

/** Same set the server accepts. Settings stays out: it cannot be turned off. */
const MENU_KEYS = new Set([
  'chat', 'work', 'drive', 'dashboards', 'feed', 'docs', 'sheets', 'slides',
  'chart-designer', 'query-editor', 'notebooks', 'spatial',
  'apps', 'agent', 'alerts', 'agents', 'models', 'ai-decisions',
  'data', 'prepare', 'pipelines', 'semantic-layer', 'catalog', 'recordings',
]);

type Shown = 'everyone' | 'admins' | 'limited';
type LimitKind = 'off' | 'roles' | 'members';

function shownOf(level: string | undefined): Shown {
  if (level === 'admins') return 'admins';
  if (!level || level === 'everyone') return 'everyone';
  return 'limited';
}

function idsOf(level: string | undefined, kind: LimitKind): string[] {
  if (!level?.startsWith(`${kind}:`)) return [];
  return level.slice(kind.length + 1).split(',').filter(Boolean);
}

/** What the organization shows in the menu. Access itself stays with roles and the plan. */
export default function MenuTab() {
  const t = useTranslations('settings_menu');
  const tNav = useTranslations('nav');
  const message = notify;
  const client = useQueryClient();
  const menu = useOrgMenu();
  const { features } = useSubscriptionStore();
  const orgId = useOrganizationStore((s) => s.currentOrganization?.id);
  const { members } = useOrganizationMembers(orgId);
  const orgRoles = useRoleStore((s) => s.orgRoles);
  const fetchOrgRoles = useRoleStore((s) => s.fetchOrgRoles);
  const [draftKind, setDraftKind] = useState<Record<string, LimitKind>>({});

  useEffect(() => {
    void fetchOrgRoles();
  }, [fetchOrgRoles]);

  // Everything the plan includes, whatever is switched off now: that's what can be switched on.
  const items = useMemo<NavItemDef[]>(() => filterSidebarItems(buildEnterpriseSidebarItems(true), {
    hasFeature: (feature) => (features as Record<string, unknown> | undefined)?.[feature] !== false,
  }), [features]);

  const save = async (key: string, level: MenuLevel) => {
    if (!MENU_KEYS.has(key)) return;
    const before = client.getQueryData<{ items: OrgMenu }>(ORG_MENU_KEY);
    const next = Object.fromEntries(
      Object.entries({ ...menu, [key]: level }).filter(([item]) => MENU_KEYS.has(item)),
    ) as OrgMenu;
    client.setQueryData(ORG_MENU_KEY, { items: next });
    try {
      await fetchApi('/api/organizations/me/menu', { method: 'PUT', body: JSON.stringify({ items: next }) });
      message.success({ content: t('saved'), key: 'org-menu-save', duration: 1.5 });
    } catch (error) {
      client.setQueryData(ORG_MENU_KEY, before);
      message.error(error instanceof Error && error.message ? error.message : t('failed'));
    }
  };

  const chooseKind = (key: string, kind: LimitKind) => {
    setDraftKind((current) => ({ ...current, [key]: kind }));
    const level = menu[key];
    if (kind === 'off') {
      void save(key, 'off');
      return;
    }
    if (!level?.startsWith(`${kind}:`)) void save(key, 'off');
  };

  const toggleId = (key: string, kind: 'roles' | 'members', id: string, on: boolean) => {
    const current = idsOf(menu[key], kind);
    const next = on ? [...current, id] : current.filter((item) => item !== id);
    void save(key, next.length ? `${kind}:${next.join(',')}` : 'off');
  };

  const row = (key: string, labelKey: string) => {
    const level = menu[key];
    const shown = shownOf(level);
    const kind = draftKind[key] ?? (level?.startsWith('roles:') ? 'roles' : level?.startsWith('members:') ? 'members' : 'off');
    const label = tNav(labelKey as 'feed');
    return (
      <div key={key} className="settings-menu-row border-b border-border py-2.5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-sm">{label}</span>
          <Segmented<Shown>
            size="sm"
            label={label}
            value={shown}
            onChange={(value) => {
              if (value === 'limited') {
                setDraftKind((current) => ({ ...current, [key]: current[key] ?? 'off' }));
                if (shown !== 'limited') void save(key, 'off');
                return;
              }
              void save(key, value);
            }}
            options={[
              { value: 'everyone', label: t('everyone') },
              { value: 'admins', label: t('admins') },
              { value: 'limited', label: t('off') },
            ]}
          />
        </div>
        {shown === 'limited' ? (
          <div className="mt-2 flex flex-col gap-2 rounded-lg bg-muted/50 p-2">
            <Segmented<LimitKind>
              size="sm"
              label={t('limited_who')}
              value={kind}
              onChange={(value) => chooseKind(key, value)}
              options={[
                { value: 'off', label: t('hidden') },
                { value: 'roles', label: t('groups') },
                { value: 'members', label: t('people') },
              ]}
            />
            <p className="m-0 text-xs text-muted-foreground">{t('limited_hint')}</p>
            {kind === 'roles' ? (
              <div className="flex max-h-40 flex-col gap-1 overflow-auto">
                {orgRoles.filter((role) => role.is_active && !role.is_deleted).map((role) => (
                  <label key={role.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={idsOf(level, 'roles').includes(role.id)}
                      onCheckedChange={(checked) => toggleId(key, 'roles', role.id, checked === true)}
                    />
                    {role.display_name || role.name}
                  </label>
                ))}
              </div>
            ) : null}
            {kind === 'members' ? (
              <div className="flex max-h-40 flex-col gap-1 overflow-auto">
                {members.map((member) => (
                  <label key={member.user_id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={idsOf(level, 'members').includes(member.user_id)}
                      onCheckedChange={(checked) => toggleId(key, 'members', member.user_id, checked === true)}
                    />
                    {member.email || member.username || member.user_id}
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <AicserUi>
      <div className="max-w-2xl">
        <p className="m-0 mb-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        <p className="m-0 mb-3 text-xs text-muted-foreground">{t('applies')}</p>
        {items.map((item) => {
          if (item.kind === 'divider') return null;
          if (item.kind === 'link') return row(item.key, item.labelKey);
          return (
            <div key={item.key} className="mt-4">
              <span className="text-sm font-medium">{tNav(item.labelKey as 'feed')}</span>
              {item.children.map((child) => row(child.key, child.labelKey))}
            </div>
          );
        })}
        <div className="mt-4">{row('recordings', 'recordings')}</div>
      </div>
    </AicserUi>
  );
}
