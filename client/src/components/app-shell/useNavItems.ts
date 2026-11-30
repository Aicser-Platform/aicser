'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/utils/api';
import { usePathname, useSearchParams } from 'next/navigation';
import { useMenuAudience, useMenuBuilders, useOrgMenu } from '@/hooks/useOrgMenu';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/constants/permissions';
import { useSubscriptionStore } from '@/stores/useSubscriptionStore';
import { useSandboxStatus } from '@/hooks/useSandboxStatus';
import { isAiFrontendEnabled } from '@/utils/aiAvailability';
import {
  buildCommunitySidebarItems,
  buildEnterpriseSidebarItems,
  defaultFoldedSections,
  filterSidebarItems,
  linkAllowed,
  menuLevelOf,
  selectedKeyForPathname,
  type NavItemDef,
} from '@/layouts/Navigation/navConfig';

export const isEnterpriseEdition = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());

const ALL_TOOLS_KEY = 'aicser.nav.allTools';

/** The current page's nav key (sidebar, tab bar and header crumb agree on it). */
export function useSelectedNavKey(): string {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ? `?${searchParams.toString()}` : null;
  return React.useMemo(() => selectedKeyForPathname(pathname, search), [pathname, search]);
}

/** Plan features: unknown (loading, CE) counts as on, so nothing flickers away. */
export function useHasFeature() {
  const { features, loading } = useSubscriptionStore();
  return React.useCallback(
    (feature: string) => {
      if (!isEnterpriseEdition) return true;
      if (loading || !features || Object.keys(features).length === 0) return true;
      const value = features[feature];
      return typeof value === 'boolean' ? value : true;
    },
    [features, loading]
  );
}

/** Whether this person leads a department (Company opens for them without company:view). Enterprise only. */
function useCompanyLead(enabled: boolean): boolean | undefined {
  const q = useQuery({
    queryKey: ['company', 'access'],
    queryFn: () => fetchApi<{ open: boolean; view: boolean; heads: string[] }>('api/company/access'),
    enabled: enabled && isEnterpriseEdition,
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!enabled || !isEnterpriseEdition) return false;
  if (q.isError) return false;
  return q.data ? q.data.heads.length > 0 : undefined;
}

/** Whether this person may open a page, by the same rules as the sidebar (plan, role, Settings › Menu). */
export function useNavLinkAllowed(key: string): boolean {
  const hasFeature = useHasFeature();
  const { hasPermission, loading: permissionsLoading } = usePermissions();
  const menu = useOrgMenu();
  const audience = useMenuAudience();
  const aiOff = key === 'chat' && !(isEnterpriseEdition && isAiFrontendEnabled());
  const companyLead = useCompanyLead(key === 'company' && !permissionsLoading && !hasPermission(Permission.COMPANY_VIEW));
  return !aiOff && linkAllowed(key, {
    companyLead,
    hasFeature,
    hasPermission: permissionsLoading ? undefined : (code) => hasPermission(code as Permission),
    menu,
    isAdmin: hasPermission(Permission.ORG_EDIT),
    userId: audience.userId,
    roleIds: audience.roleIds,
    // A builder page is a menu choice, not access: whoever may open it, may.
    showAllTools: true,
  });
}

/** Holds one of the organization's builder roles (admins always count). Undefined until both are known. */
function useIsBuilder(isAdmin: boolean, roleIds: string[] | undefined): boolean | undefined {
  const builders = useMenuBuilders();
  if (!isEnterpriseEdition) return true;
  if (isAdmin) return true;
  if (!builders || !roleIds) return undefined;
  return roleIds.some((id) => builders.includes(id));
}

/**
 * Sidebar entries for this person: edition, plan, role and the organization's menu choices (Settings › Menu).
 * People who only view and ask, and try-it guests, start with the everyday pages ("Show all tools" a click away).
 */
export function useSidebarItems() {
  const pathname = usePathname();
  const hasFeature = useHasFeature();
  const { hasPermission, loading: permissionsLoading } = usePermissions();
  const menu = useOrgMenu();
  const audience = useMenuAudience();
  const showAiNav = isEnterpriseEdition && isAiFrontendEnabled();
  const companyLead = useCompanyLead(!permissionsLoading && !hasPermission(Permission.COMPANY_VIEW));
  const isAdmin = hasPermission(Permission.ORG_EDIT);
  // A try-it guest starts on the everyday pages too: ask, see, share. The rest is a click away.
  const sandboxGuest = useSandboxStatus()?.tier === 'guest';
  const builder = useIsBuilder(isAdmin, audience.roleIds);
  const isBuilder = sandboxGuest ? false : builder;

  const [showAllTools, setShowAllTools] = React.useState(false);
  React.useEffect(() => {
    try {
      setShowAllTools(localStorage.getItem(ALL_TOOLS_KEY) === '1');
    } catch {
      // only a convenience
    }
  }, []);
  const toggleAllTools = React.useCallback(() => {
    setShowAllTools((value) => {
      try {
        localStorage.setItem(ALL_TOOLS_KEY, value ? '0' : '1');
      } catch {
        // only a convenience
      }
      return !value;
    });
  }, []);
  // Opening a builder page from a link shows the builder pages too, so the person sees where they are; any other page
  // (Company, Dashboards…) keeps the everyday menu.
  const currentKey = selectedKeyForPathname(pathname);
  const onBuilderPage = Boolean(currentKey) && menuLevelOf(currentKey!, menu) === 'builders';
  const allTools = showAllTools || onBuilderPage;

  // Builder pages (Settings › Menu) are in the menu for builders; everyone else sees the everyday menu and reaches
  // the rest with "Show all tools", within what their role allows.
  const build = React.useCallback((withAll: boolean) => filterSidebarItems(buildEnterpriseSidebarItems(showAiNav), {
    companyLead,
    hasFeature,
    hasPermission: permissionsLoading ? undefined : (code) => hasPermission(code as Permission),
    menu,
    isAdmin,
    isBuilder,
    showAllTools: withAll,
    userId: audience.userId,
    roleIds: audience.roleIds,
  }), [showAiNav, companyLead, hasFeature, hasPermission, permissionsLoading, menu, isAdmin, isBuilder, audience.userId, audience.roleIds]);
  const enterpriseItems = React.useMemo(() => build(allTools), [build, allTools]);
  const everyTool = React.useMemo(() => build(true), [build]);
  const everyday = React.useMemo(() => build(false), [build]);
  const communityItems = React.useMemo(() => buildCommunitySidebarItems(), []);

  const canBuild = hasPermission(Permission.QUERY_SAVE) || hasPermission(Permission.CHART_EDIT);
  const canManageData = hasPermission(Permission.DATA_CONNECT) || isAdmin;
  const defaultFolded = React.useMemo(
    () => (permissionsLoading ? [] : defaultFoldedSections({ canBuild, canManageData })),
    [permissionsLoading, canBuild, canManageData]
  );

  // The switch shows only when it would change something: someone who isn't a builder, with builder pages to reach.
  const count = (list: NavItemDef[]) => list.reduce((n, i) => n + (i.kind === 'section' ? i.children.length : i.kind === 'link' ? 1 : 0), 0);
  const viewsOnly = isEnterpriseEdition && isBuilder === false && count(everyTool) > count(everyday);
  const essentialsOnly = viewsOnly && !allTools;
  const items = isEnterpriseEdition ? enterpriseItems : communityItems;

  return { items, defaultFolded, viewsOnly, essentialsOnly, toggleAllTools };
}
