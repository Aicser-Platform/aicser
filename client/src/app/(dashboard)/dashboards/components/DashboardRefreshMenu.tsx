'use client';

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { AUTO_REFRESH_INTERVAL_OPTIONS } from '../hooks/useDashboardRefresh';

type Props = {
  onRefresh: () => void;
  refreshing?: boolean;
  lastRefreshedLabel?: string;
  autoRefreshMinutes?: number;
  /** Left out where the dashboard can't be changed: only "refresh now" shows. */
  onAutoRefreshIntervalChange?: (minutes: number) => void;
};

/** Refresh the dashboard's data now, or on an interval. */
export function DashboardRefreshMenu({
  onRefresh,
  refreshing = false,
  lastRefreshedLabel,
  autoRefreshMinutes = 0,
  onAutoRefreshIntervalChange,
}: Props) {
  const t = useTranslations('dashboards');
  const refreshTip = lastRefreshedLabel ? `${t('refresh_data')} · ${lastRefreshedLabel}` : t('refresh_data');
  const onRefreshKey = (key: string) => {
    if (key === '__refresh_now__') onRefresh();
    else onAutoRefreshIntervalChange?.(Number(key.slice('interval:'.length)));
  };

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="icon-only-btn"
              disabled={refreshing}
              aria-haspopup="menu"
              aria-label={t('refresh_menu_aria')}
            >
              {refreshing ? <Spinner /> : <RefreshCw />}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{refreshTip}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={refreshing} onSelect={() => onRefreshKey('__refresh_now__')}>
          <RefreshCw /> {t('refresh_now_action')}
        </DropdownMenuItem>
        {onAutoRefreshIntervalChange ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup value={`interval:${autoRefreshMinutes}`} onValueChange={onRefreshKey}>
              {AUTO_REFRESH_INTERVAL_OPTIONS.map((minutes) => (
                <DropdownMenuRadioItem key={minutes} value={`interval:${minutes}`}>
                  {minutes === 0 ? t('refresh_auto_off') : t('refresh_auto_every', { minutes })}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default DashboardRefreshMenu;
