'use client';

import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { LayoutGrid, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { DiscoverNotifications } from '@/components/discover/DiscoverNotifications';
import { useAuthStore } from '@/stores/useAuthStore';
import { useThemeMode } from '@/components/Providers/ThemeModeContext';
import { getDefaultAppPath } from '@/utils/appPaths';
import './PublicShell.css';
import { UiText } from '@/lib/i18n/uiText';

type Props = {
  children: React.ReactNode;
};

/** Minimal chrome for anonymous /discover — no dashboard sidebar or header. */
export function PublicShell({ children }: Props) {
  const t = useTranslations('discover');
  const trial = useTranslations('sandbox');
  const pathname = usePathname();
  const onTry = pathname === '/try' || Boolean(pathname?.startsWith('/try/'));
  const { isAuthenticated } = useAuthStore();
  const { isDarkMode, setIsDarkMode } = useThemeMode();

  // Detail page routes (e.g. /discover/[id]) benefit from a wider container for rich charts/dashboards
  const isDetailPage = Boolean(
    pathname &&
      pathname.startsWith('/discover/') &&
      pathname !== '/discover' &&
      !pathname.startsWith('/discover/author')
  );
  const themeLabel = isDarkMode ? t('theme_light') : t('theme_dark');

  return (
    <AicserUi>
      <div className="public-shell">
        <header className="public-shell-header">
          <Link href="/discover" className="public-shell-brand" aria-label={onTry ? 'Aicser' : 'Aicser Discover'}>
            <Image
              src="/aiser-logo.png"
              alt="Aicser Logo"
              width={30}
              height={30}
              className="public-shell-brand-logo"
              priority
            />
            <span className="public-shell-brand-title"><UiText s="Aicser" /></span>
            {onTry ? null : <span className="public-shell-brand-badge">{t('discover_badge')}</span>}
          </Link>
          <nav className="public-shell-nav">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="public-shell-theme-toggle"
                  aria-label={themeLabel}
                  onClick={() => setIsDarkMode(!isDarkMode)}
                >
                  {isDarkMode ? <Sun className="public-shell-sun-icon" /> : <Moon />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{themeLabel}</TooltipContent>
            </Tooltip>
            {isAuthenticated ? (
              <>
                <DiscoverNotifications />
                <Button asChild className="public-shell-open-app-btn">
                  <Link href={getDefaultAppPath()} className="public-shell-open-app-link">
                    <LayoutGrid />
                    {t('open_app')}
                  </Link>
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" asChild className="public-shell-signin-btn">
                  <Link href="/login" className="public-shell-auth-link">
                    {t('sign_in')}
                  </Link>
                </Button>
                <Button asChild className="public-shell-signup-btn">
                  <Link href="/login?mode=signup" className="public-shell-auth-link">
                    {t('sign_up_free')}
                  </Link>
                </Button>
              </>
            )}
          </nav>
        </header>
        <main className={`public-shell-main ${isDetailPage ? 'public-shell-main--detail' : ''}`}>
          {children}
        </main>
        <footer className="public-shell-footer">
          <span>{onTry ? trial('try_footer') : t('footer_tagline')}</span>
        </footer>
      </div>
    </AicserUi>
  );
}

export default PublicShell;
