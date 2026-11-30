'use client';

import { useQuery } from '@tanstack/react-query';
import { useOrganizationMembers } from '@/hooks/useOrganizationMembers';
import { useAuthStore } from '@/stores/useAuthStore';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { fetchApi } from '@/utils/api';

/** everyone, builders, admins, off, or members:<id>,<id> / roles:<id>,<id>. */
export type MenuLevel = string;
export type OrgMenu = Record<string, MenuLevel>;

export const ORG_MENU_KEY = ['org-menu'];

const isEnterprise = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION ?? '').toLowerCase());

/** What the organization shows in the menu. Assistants stay out until the answer arrives, so they don't flash. */
export type OrgMenuData = { items: OrgMenu; builders?: string[] };

function useOrgMenuData() {
  return useQuery({
    queryKey: ORG_MENU_KEY,
    queryFn: () => fetchApi<OrgMenuData>('/api/organizations/me/menu'),
    enabled: isEnterprise,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useOrgMenu(): OrgMenu {
  const { data, isError } = useOrgMenuData();
  if (!isEnterprise || isError) return {};
  return data?.items ?? { agents: 'off' };
}

/** The roles the organization counts as builders (owners and admins until it chooses). Undefined while loading. */
export function useMenuBuilders(): string[] | undefined {
  const { data, isError } = useOrgMenuData();
  if (!isEnterprise || isError) return [];
  return data?.builders;
}

/**
 * Who is looking at the menu, so a "specific people" or "user groups" choice can hide a page.
 * Empty while members are still loading: the sidebar stays as it is until we know.
 */
export function useMenuAudience(): { userId?: string; roleIds?: string[] } {
  const user = useAuthStore((s) => s.user);
  const orgId = useOrganizationStore((s) => s.currentOrganization?.id);
  const { members, isLoading } = useOrganizationMembers(orgId, isEnterprise && Boolean(orgId));
  if (!isEnterprise || !orgId || isLoading) return {};
  const me = members.find((m) => m.user_id === user?.user_id || m.user_id === user?.id);
  return {
    userId: me?.user_id ?? user?.user_id ?? user?.id,
    roleIds: (me?.roles ?? []).map((r) => r.id),
  };
}
