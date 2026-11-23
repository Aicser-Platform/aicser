'use client';

import React from 'react';
import { Compass } from 'lucide-react';
import FeedSidebar from '@/app/(dashboard)/feed/components/FeedSidebar';
import type { AssetType, FeedSidebarData, LeaderboardSortBy, LeaderboardTimeRange } from '@/services/socialFeedService';
import { useTranslations } from 'next-intl';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';

interface FeedDiscoveryDrawerProps {
  open: boolean;
  onClose: () => void;
  data: FeedSidebarData;
  loading?: boolean;
  timeRange: LeaderboardTimeRange;
  contentType: AssetType | 'all';
  sortBy: LeaderboardSortBy;
  onChangeTimeRange: (value: LeaderboardTimeRange) => void;
  onChangeContentType: (value: AssetType | 'all') => void;
  onChangeSortBy: (value: LeaderboardSortBy) => void;
  onOpenItem: (postId: string) => void;
  onLikeItem: (postId: string) => void;
  onSaveItem: (postId: string) => void;
  onTagClick?: (tag: string) => void;
}

const FeedDiscoveryDrawer: React.FC<FeedDiscoveryDrawerProps> = ({
  open,
  onClose,
  data,
  loading,
  timeRange,
  contentType,
  sortBy,
  onChangeTimeRange,
  onChangeContentType,
  onChangeSortBy,
  onOpenItem,
  onLikeItem,
  onSaveItem,
  onTagClick,
}) => {
  const t = useTranslations('feed_page');

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent side="bottom" className="h-[85dvh] max-h-[85dvh] w-full overflow-y-auto sm:max-w-none">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Compass className="size-4" />
            {t('discover_sidebar')}
          </SheetTitle>
        </SheetHeader>
        <div className="overflow-y-auto px-4 pb-4">
          <FeedSidebar
            data={data}
            loading={loading}
            timeRange={timeRange}
            contentType={contentType}
            sortBy={sortBy}
            onChangeTimeRange={onChangeTimeRange}
            onChangeContentType={onChangeContentType}
            onChangeSortBy={onChangeSortBy}
            onOpenItem={(postId) => {
              onOpenItem(postId);
              onClose();
            }}
            onLikeItem={onLikeItem}
            onSaveItem={onSaveItem}
            onTagClick={onTagClick}
            showRecommended
          />
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default FeedDiscoveryDrawer;
