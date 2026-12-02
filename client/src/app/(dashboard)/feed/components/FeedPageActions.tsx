'use client';

import React from 'react';
import { Compass, LayoutDashboard, MessageSquare, MoreHorizontal, Share2, Star } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

interface FeedPageActionsProps {
  onDiscover?: () => void;
}

const FeedPageActions: React.FC<FeedPageActionsProps> = ({ onDiscover }) => {
  const t = useTranslations('feed_page');
  const router = useRouter();
  const ee = isEnterpriseEdition();
  const exploreLabel = ee ? t('explore_with_ai') : t('explore_query_editor_cta');

  return (
    <AicserUi>
      <div className="flex items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button aria-label={t('share_insight')} onClick={() => router.push('/feed/publish')}>
              <Share2 />
              <span className="hidden sm:inline">{t('share_insight')}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('share_insight')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-label={exploreLabel}
              onClick={() => router.push(ee ? '/chat' : '/query-editor')}
            >
              <MessageSquare />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{exploreLabel}</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label={t('more_menu_aria')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => router.push('/feed/publish')}>
              <Share2 />
              {t('share_insight')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push('/feed/saved')}>
              <Star />
              {t('saved')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push('/dashboards')}>
              <LayoutDashboard />
              {t('my_dashboards')}
            </DropdownMenuItem>
            {onDiscover ? (
              <DropdownMenuItem onSelect={() => onDiscover()}>
                <Compass />
                {t('discover')}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </AicserUi>
  );
};

export default FeedPageActions;
