'use client';
export const dynamic = 'force-dynamic';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, MessageSquare } from 'lucide-react';
import { useRouter } from 'next/navigation';
import FeedCard from '../components/FeedCard';
import FeedCardSkeleton from '../components/FeedCardSkeleton';
import { socialFeedService } from '@/services/socialFeedService';
import type { FeedItem } from '@/services/socialFeedService';
import { useTranslations } from 'next-intl';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { useFeedInteractions } from '@/hooks/feed/useFeedInteractions';
import { errorMessage } from '@/hooks/feed/feedInteractionUtils';
import { notify as message } from '@/lib/ui/notify';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';

const COMMENTED_FETCH_PAGE_SIZE = 100;
const COMMENTED_FETCH_MAX_ITEMS = 200;
const COMMENTED_SKELETON_COUNT = 4;

const CommentedFeedPage: React.FC = () => {
  const t = useTranslations('feed_page');
  const router = useRouter();
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const itemsRef = useRef<FeedItem[]>([]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const {
    pendingInteractions,
    handleReact,
    handleSave,
    handleAddComment,
    handleToggleFollow,
    handleDeleteItem,
    handleUpdatePost,
    handleCommentDeleted,
  } = useFeedInteractions(items, setItems);

  const loadCommentedItems = useCallback(async () => {
    setLoading(true);
    try {
      const collected: FeedItem[] = [];
      let offset = 0;
      let total = Number.POSITIVE_INFINITY;

      while (offset < total && collected.length < COMMENTED_FETCH_MAX_ITEMS) {
        const limit = Math.min(COMMENTED_FETCH_PAGE_SIZE, COMMENTED_FETCH_MAX_ITEMS - collected.length);
        const response = await socialFeedService.getCommentedFeed({ sort: 'recent', limit, offset });
        const pageItems = response.items ?? [];
        collected.push(...pageItems);
        total = response.total;
        offset += pageItems.length;
        if (pageItems.length === 0) break;
      }

      setItems(collected);
      itemsRef.current = collected;
    } catch (error) {
      message.error(errorMessage(error, t('failed_load_commented')));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadCommentedItems();
  }, [loadCommentedItems]);

  return (
    <DashboardPageShell maxWidth={900}>
      <DashboardPageHeader
        icon={<MessageSquare className="size-4" />}
        title={t('commented_items_title')}
        description={t('commented_page_desc')}
        extra={
          <AicserUi>
            <Button variant="outline" onClick={() => router.push('/feed')}>
              <ArrowLeft />
              {t('back_to_feed')}
            </Button>
          </AicserUi>
        }
      />

      <div className="page-body">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
          {loading && (
            <div className="flex flex-col gap-6">
              {Array.from({ length: COMMENTED_SKELETON_COUNT }).map((_, index) => (
                <FeedCardSkeleton key={`commented-skeleton-${index}`} compact />
              ))}
            </div>
          )}

          {!loading && items.length === 0 && (
            <AicserUi>
              <Empty description={t('commented_empty')} className="my-12 rounded-xl py-12 shadow-sm ring-1 ring-foreground/10" />
            </AicserUi>
          )}

          {!loading && items.length > 0 && (
            <div className="flex flex-col gap-6">
              {items.map((item) => (
                <FeedCard
                  key={item.id}
                  item={item}
                  onReact={handleReact}
                  onSave={handleSave}
                  onAddComment={handleAddComment}
                  onToggleFollow={handleToggleFollow}
                  onDeleteItem={handleDeleteItem}
                  onUpdatePost={handleUpdatePost}
                  onCommentDeleted={handleCommentDeleted}
                  interactionState={pendingInteractions[item.id]}
                  compact
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </DashboardPageShell>
  );
};

export default CommentedFeedPage;
