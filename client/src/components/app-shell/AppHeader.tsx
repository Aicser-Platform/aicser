'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronRight, CircleDot, Database, Plus, Search, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Separator } from '@/components/aicser-ui/separator';
import { SidebarTrigger, useSidebar } from '@/components/aicser-ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { GuideLauncher } from '@/components/guide/GuideLauncher';
import { NAV_LABEL_KEYS, NAV_ROUTES } from '@/layouts/Navigation/navConfig';
import { useCanRecord } from '@/recorder/useCanRecord';
import { useRecorder } from '@/recorder/store';
import { useHeaderStore } from '@/stores/useHeaderStore';
import { asDynamicModule } from '@/utils/asDynamicModule';
import { UserMenu } from './UserMenu';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { WorkTray } from './WorkTray';
import { isEnterpriseEdition, useNavLinkAllowed, useSelectedNavKey } from './useNavItems';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { KINDS } from '@/lib/drive/kinds';
import { openRecorder } from '@/recorder/open';
import { useUiText } from '@/lib/i18n/uiText';

const ThemeCustomizer = dynamic(
  () =>
    import('@/ee-lazy/ThemeCustomizer').then((m) =>
      asDynamicModule<{ open?: boolean; onClose?: () => void }>(m.ThemeCustomizer, () => null)
    ),
  { ssr: false }
);
const SandboxBar = dynamic(
  () => import('@/ee-lazy/SandboxBar').then((m) => asDynamicModule(m.SandboxBar, () => null)),
  { ssr: false }
);
const ActivityInboxBell = dynamic(
  () => import('@/ee-lazy/ActivityInboxBell').then((m) => asDynamicModule(m.ActivityInboxBell, () => null)),
  { ssr: false }
);

/** Inside an item of a list (a sheet, a notebook): the way back to the list, as the trail's last step. */
function PageCrumb({ withSeparator }: { withSeparator: boolean }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const key = useSelectedNavKey();
  const labelKey = key ? NAV_LABEL_KEYS[key] : undefined;
  if (!key || !labelKey) return null;
  const listPath = (NAV_ROUTES[key] || '').split('?')[0];
  if (!listPath || !pathname || pathname === listPath || !pathname.startsWith(`${listPath}/`)) return null;
  return (
    <>
      {withSeparator ? <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
      <Link
        href={listPath}
        className="max-w-[220px] truncate rounded px-1 text-sm font-medium text-muted-foreground no-underline hover:text-foreground hover:underline"
      >
        {t(labelKey)}
      </Link>
    </>
  );
}

function IconAction({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * One way to make anything, from every page: connect data, an Office file, or an analysis. Office files and
 * notebooks are created by Drive (?new=<kind>), so there is one create path.
 */
function NewMenu({ onConnect, connectLabel, highlightConnect }: { onConnect?: () => void; connectLabel: string; highlightConnect: boolean }) {
  const t = useTranslations('header');
  const router = useRouter();
  const drive = useNavLinkAllowed('drive');
  const dashboards = useNavLinkAllowed('dashboards');
  const charts = useNavLinkAllowed('chart-designer');
  const sql = useNavLinkAllowed('query-editor');
  const notebooks = useNavLinkAllowed('notebooks');
  const item = (kind: keyof typeof KINDS, label: string, href: string) => {
    const Icon = KINDS[kind].icon;
    return (
      <DropdownMenuItem key={kind} onSelect={() => router.push(href)}>
        <Icon /> {label}
      </DropdownMenuItem>
    );
  };
  const office = drive ? [item('doc', t('new_doc'), '/drive?new=doc'), item('sheet', t('new_sheet'), '/drive?new=sheet'), item('slides', t('new_slides'), '/drive?new=slides')] : [];
  const analysis = [
    ...(dashboards ? [item('dashboard', t('new_dashboard'), '/dashboards')] : []),
    ...(charts ? [item('chart', t('new_chart'), '/chart-designer')] : []),
    ...(sql ? [item('query', t('new_query'), '/query-editor')] : []),
    ...(notebooks && drive ? [item('notebook', t('new_notebook'), '/drive?new=notebook')] : []),
  ];
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="relative text-primary-hover dark:text-primary" aria-label={t('new')} data-guide="connect-data">
              <Plus />
              {highlightConnect ? <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-destructive" /> : null}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('new')}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-56">
        {onConnect ? (
          <DropdownMenuItem onSelect={onConnect}>
            <Database /> {connectLabel}
          </DropdownMenuItem>
        ) : null}
        {office.length ? <>{onConnect ? <DropdownMenuSeparator /> : null}{office}</> : null}
        {analysis.length ? <><DropdownMenuSeparator />{analysis}</> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Props = {
  isMobile: boolean;
  onOpenDataSourceModal?: () => void;
  /** No data source yet: a dot on Connect so first-time users notice it. */
  highlightConnectData?: boolean;
  /** Data sources failing to connect, shown up front instead of only in Settings. */
  failedDataSourcesCount?: number;
};

/** Desktop-style header: sidebar toggle · organization › project › page · search, actions, account. */
export function AppHeader({
  isMobile,
  onOpenDataSourceModal,
  highlightConnectData = false,
  failedDataSourcesCount = 0,
}: Props) {
  const uiText = useUiText();
  const t = useTranslations('header');
  const router = useRouter();
  const { open } = useSidebar();
  const { extraLeft, extraRight } = useHeaderStore();
  const canRecord = useCanRecord() && !isMobile;
  const recording = useRecorder((s) => s.phase !== 'idle');
  const [customizerOpen, setCustomizerOpen] = React.useState(false);
  const [shortcut, setShortcut] = React.useState('Ctrl K');

  React.useEffect(() => {
    if (/mac|iphone|ipad/i.test(navigator.platform)) setShortcut('⌘K');
  }, []);
  // Opened from the account menu, with the other appearance choices.
  React.useEffect(() => {
    const show = () => setCustomizerOpen(true);
    window.addEventListener('open-theme-customizer', show);
    return () => window.removeEventListener('open-theme-customizer', show);
  }, []);

  const connectLabel = highlightConnectData ? t('connect_first_data_source') : t('connect_data_source');
  const failingLabel = t('data_sources_failing', { count: failedDataSourcesCount });

  return (
    <header className="layout-app-header no-print flex h-[var(--app-header-height,52px)] shrink-0 items-center gap-1.5 border-b bg-background px-2 sm:px-3">
      {isMobile ? (
        // eslint-disable-next-line @next/next/no-img-element -- a 28px static logo
        <img src="/aiser-logo.png" alt="" className="size-7 shrink-0 rounded-md" />
      ) : (
        <>
          <SidebarTrigger label={open ? t('collapse_sidebar') : t('open_sidebar')} />
          <Separator orientation="vertical" className="mx-1 h-4" />
        </>
      )}

      <nav aria-label={uiText("Breadcrumb")} className="flex min-w-0 items-center gap-1">
        {isEnterpriseEdition ? <WorkspaceSwitcher compact={isMobile} /> : null}
        {!isMobile ? <PageCrumb withSeparator={isEnterpriseEdition} /> : null}
      </nav>
      {extraLeft}

      <div className="ml-auto flex shrink-0 items-center gap-1">
        {extraRight}
        {failedDataSourcesCount > 0 ? (
          <IconAction label={failingLabel}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-destructive"
              aria-label={failingLabel}
              onClick={() => router.push('/settings?tab=data-sources')}
            >
              <TriangleAlert />
            </Button>
          </IconAction>
        ) : null}
        {isEnterpriseEdition ? <SandboxBar /> : null}
        {/* Same as ⌘K / Ctrl K: pages, settings and everything people have named. */}
        <Button
          variant="outline"
          size={isMobile ? 'icon-sm' : 'sm'}
          className="text-muted-foreground sm:w-48 sm:justify-start"
          aria-label={t('search')}
          onClick={() => window.dispatchEvent(new CustomEvent('open-command-palette'))}
        >
          <Search />
          {!isMobile ? (
            <>
              <span>{t('search')}</span>
              <kbd className="ml-auto rounded border bg-muted px-1 font-sans text-[10px]">{shortcut}</kbd>
            </>
          ) : null}
        </Button>
        <WorkTray />
        <NewMenu
          onConnect={onOpenDataSourceModal}
          connectLabel={connectLabel}
          highlightConnect={highlightConnectData}
        />
        {canRecord ? (
          <IconAction label={t('record')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className={recording ? 'text-red-500' : undefined}
              aria-label={t('record')}
              disabled={recording}
              onClick={() => openRecorder()}
            >
              <CircleDot />
            </Button>
          </IconAction>
        ) : null}
        <GuideLauncher />
        {isEnterpriseEdition ? <ActivityInboxBell /> : null}
        <UserMenu />
      </div>

      {isEnterpriseEdition ? <ThemeCustomizer open={customizerOpen} onClose={() => setCustomizerOpen(false)} /> : null}
    </header>
  );
}
