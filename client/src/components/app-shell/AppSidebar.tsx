'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { resumeHref } from '@/lib/ui/lastTab';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/aicser-ui/sidebar';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/utils/api';
import { NAV_HINT_KEYS, NAV_ROUTES, NAV_LABEL_KEYS, hostedSelectedKey, type NavLinkDef } from '@/layouts/Navigation/navConfig';
import { preloadRoute } from '@/layouts/Navigation/routePreload';
import { NAV_ICONS } from './navIcons';
import { isEnterpriseEdition, useSelectedNavKey, useSidebarItems } from './useNavItems';
import { pinnedAppHref } from '@/lib/appPins';
import { usePinnedApps } from './usePinnedApps';

const FOLD_STORAGE_KEY = 'aicser.nav.folded';
const CHAT_PRELOAD_DELAY_MS = 3000;

function readFolded(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(FOLD_STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function writeFolded(value: Record<string, boolean>) {
  try {
    window.localStorage.setItem(FOLD_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // storage unavailable: folding still works for this visit
  }
}

/** How many things wait for the person (the "Needs me" tab of My work), shown on its sidebar item. */
function useNeedsMeCount(enabled: boolean): number {
  const q = useQuery({
    queryKey: ['inbox'],
    queryFn: () => fetchApi<{ items: { needs_me?: boolean }[] }>('notifications/inbox'),
    enabled,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  // Every nav item calls this and shares the ['inbox'] cache, so only the enabled one may count.
  return enabled ? (q.data?.items ?? []).filter((i) => i.needs_me).length : 0;
}

/** Unread team messages (channels and direct messages), on whichever entry holds them: Ask, or Channels. */
function useChannelUnread(enabled: boolean): { unread: number; mentions: number } {
  const q = useQuery({
    queryKey: ['channels', 'unread'],
    queryFn: async () => {
      const { unreadCounts } = await import('@/ee/api/channels');
      return unreadCounts();
    },
    enabled,
    refetchInterval: 120_000,
    staleTime: 60_000,
  });
  // Messages meant for the person (named, a thread they're in, a direct message) and customers waiting for an answer.
  return enabled
    ? { unread: q.data?.unread ?? 0, mentions: (q.data?.mentions ?? 0) + (q.data?.customers ?? 0) }
    : { unread: 0, mentions: 0 };
}

function NavMenuItem({ link, active }: { link: NavLinkDef; active: boolean }) {
  const t = useTranslations('nav');
  const router = useRouter();
  const work = useNeedsMeCount(link.key === 'work' && isEnterpriseEdition);
  const talk = useChannelUnread((link.key === 'chat' || link.key === 'channels') && isEnterpriseEdition);
  // @mentions and direct messages are counted; other unread chatter is a dot.
  const needs = work || talk.mentions;
  const dot = !needs && talk.unread > 0;
  const Icon = NAV_ICONS[link.key];
  const label = t(link.labelKey);
  const hintKey = NAV_HINT_KEYS[link.key];
  const hint = hintKey ? t(hintKey) : undefined;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={hint ? `${label} — ${hint}` : label}>
        <Link href={link.href} title={hint} data-guide={`nav-${link.key}`} className="relative" onMouseEnter={() => preloadRoute(link.href)}
          onClick={(e) => {
            // Back to the tab last open there; read on click so the server-drawn link stays the same.
            const to = resumeHref(link.href);
            if (to !== link.href && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); router.push(to); }
          }}>
          {Icon ? <Icon aria-hidden /> : null}
          <span>{label}</span>
          {needs || dot ? (
            <span aria-hidden className="absolute right-1 top-1 hidden h-2 w-2 rounded-full bg-primary group-data-[collapsible=icon]:block" />
          ) : null}
          {dot ? <span className="ml-auto h-2 w-2 rounded-full bg-primary group-data-[collapsible=icon]:hidden" aria-label={t('unread_messages')} /> : null}
          {needs ? (
            <span className="ml-auto rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground" aria-label={t('needs_me_count', { count: needs })}>
              {needs > 99 ? '99+' : needs}
            </span>
          ) : null}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Pins sit under Apps and open that app's own screen. Hidden on the icon rail, where there is no room for a name. */
function PinnedAppLinks() {
  const pins = usePinnedApps();
  const pathname = usePathname();
  const params = useSearchParams();
  if (!pins.length) return null;
  return pins.map((app) => {
    const href = pinnedAppHref(app);
    const active = href.startsWith('/m/')
      ? pathname === `/m/${app.id}` || (app.template === 'shop' && pathname === '/shop')
      : pathname === '/apps' && params?.get('app') === app.id;
    return (
      <SidebarMenuItem key={app.id} className="group-data-[collapsible=icon]:hidden">
        <SidebarMenuButton asChild isActive={active} tooltip={app.name}>
          <Link href={href} className="pl-8" title={app.name}>
            <span className="truncate">{app.name}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  });
}

/** Web sidebar in the desktop's style: top links, then foldable sections; a 48px icon rail when collapsed. */
export function AppSidebar() {
  const t = useTranslations('nav');
  const tCommon = useTranslations('common');
  const tHeader = useTranslations('header');
  const selectedKey = useSelectedNavKey();
  const { items, defaultFolded, viewsOnly, essentialsOnly, toggleAllTools } = useSidebarItems();
  // A page that opens as a tab of another (alerts in the AI team, pipelines in Prepare…) highlights its host.
  const selected = hostedSelectedKey(selectedKey, items);
  const billingListed = items.some(
    (i) => (i.kind === 'link' && i.key === 'billing') || (i.kind === 'section' && i.children.some((c) => c.key === 'billing')),
  );
  const brand = isEnterpriseEdition ? tCommon('brand_name') : `${tCommon('brand_name')} Community`;

  // The person's own folding (remembered) over the role default; the section holding the current page stays open.
  const [folded, setFolded] = React.useState<Record<string, boolean>>({});
  React.useEffect(() => setFolded(readFolded()), []);
  const activeSection = React.useMemo(() => {
    for (const item of items) {
      if (item.kind === 'section' && item.children.some((c) => c.key === selected)) return item.key;
    }
    return null;
  }, [items, selected]);
  const isFolded = (key: string) => key !== activeSection && (folded[key] ?? defaultFolded.includes(key));
  const toggle = (key: string) => {
    setFolded((current) => {
      const next = { ...current, [key]: !isFolded(key) };
      writeFolded(next);
      return next;
    });
  };

  // Ask is where most sessions go next: have it ready once the first page has settled.
  React.useEffect(() => {
    const id = window.setTimeout(() => preloadRoute('/chat'), CHAT_PRELOAD_DELAY_MS);
    return () => window.clearTimeout(id);
  }, []);

  const settings: NavLinkDef = { key: 'settings', labelKey: NAV_LABEL_KEYS.settings, href: NAV_ROUTES.settings };

  return (
    <Sidebar
      aria-label={t('mobile_primary_nav')}
      style={{ background: 'var(--color-bg-navigation-sider, rgb(var(--ui-sidebar)))' }}
    >
      <SidebarHeader className="h-[var(--app-header-height,52px)] justify-center border-b py-0">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild className="h-10 hover:bg-transparent">
              <Link href={NAV_ROUTES.dashboards} aria-label={brand}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a 32px static logo; next/image adds nothing here */}
                <img src="/aiser-logo.png" alt="" className="size-8 shrink-0 rounded-md" />
                <span className="truncate text-base font-semibold">{brand}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className="py-1">
        {items.map((item, index) => {
          if (item.kind === 'divider')
            return <div key={`divider-${index}`} className="mx-3 my-1 h-px bg-sidebar-border/40" />;
          if (item.kind === 'link') {
            return (
              <SidebarGroup key={item.key} className="py-0">
                <SidebarMenu>
                  <NavMenuItem link={item} active={selected === item.key || (item.key === 'chat' && selected === 'channels')} />
                </SidebarMenu>
              </SidebarGroup>
            );
          }
          const sectionFolded = isFolded(item.key);
          const hintKey = NAV_HINT_KEYS[item.key];
          return (
            <SidebarGroup key={item.key} className="pt-3">
              <SidebarGroupLabel asChild>
                <button
                  type="button"
                  className="group/section w-full justify-between border-0 bg-transparent uppercase tracking-wider hover:text-sidebar-foreground"
                  aria-expanded={!sectionFolded}
                  title={hintKey ? t(hintKey) : undefined}
                  onClick={() => toggle(item.key)}
                >
                  <span>{t(item.labelKey)}</span>
                  {sectionFolded ? (
                    <ChevronRight aria-hidden />
                  ) : (
                    <ChevronDown aria-hidden className="opacity-0 group-hover/section:opacity-100" />
                  )}
                </button>
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className={sectionFolded ? 'hidden group-data-[collapsible=icon]:flex' : undefined}>
                  {item.children.map((link) => (
                    <React.Fragment key={link.key}>
                      <NavMenuItem link={link} active={selected === link.key || (link.key === 'chat' && selected === 'channels')} />
                      {link.key === 'apps' ? <PinnedAppLinks /> : null}
                    </React.Fragment>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>

      <SidebarFooter className="border-t">
        {viewsOnly ? (
          <button
            type="button"
            onClick={toggleAllTools}
            className="w-fit border-0 bg-transparent px-2 text-left text-xs text-primary-hover hover:underline group-data-[collapsible=icon]:hidden dark:text-primary"
          >
            {essentialsOnly ? t('show_all_tools') : t('show_essentials')}
          </button>
        ) : null}
        <SidebarMenu>
          {/* Billing is a Settings page: Settings lights for it only when Billing has no entry of its own. */}
          <NavMenuItem link={settings} active={selected === 'settings' || (selected === 'billing' && !billingListed)} />
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail label={tHeader('collapse_sidebar')} />
    </Sidebar>
  );
}
