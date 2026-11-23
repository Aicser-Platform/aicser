'use client';

import React, { useCallback } from 'react';
import { Copy, Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import type { FeedItem } from '@/services/socialFeedService';
import { socialFeedService } from '@/services/socialFeedService';
import { buildDiscoverShareUrl, getStoredDiscoverReferral } from '@/hooks/discover/useDiscoverReferral';
import { useAuthStore } from '@/stores/useAuthStore';

type Props = {
  item: FeedItem;
  className?: string;
};

export function DiscoverDetailActions({ item, className }: Props) {
  const t = useTranslations('discover');
  const { user } = useAuthStore();

  const refHandle =
    user?.username?.trim() ||
    (user?.email?.includes('@') ? user.email.split('@')[0] : null);

  const handleCopyShare = useCallback(async () => {
    const url = buildDiscoverShareUrl(item.id, refHandle || getStoredDiscoverReferral());
    try {
      await navigator.clipboard.writeText(url);
      message.success(t('link_copied'));
      void socialFeedService.shareItem(item.id).catch(() => undefined);
    } catch {
      message.error(t('copy_failed'));
    }
  }, [item.id, refHandle, t]);

  const handleShare = useCallback(async () => {
    const url = buildDiscoverShareUrl(item.id, refHandle || getStoredDiscoverReferral());
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: item.title,
          text: item.description || item.title,
          url,
        });
        void socialFeedService.shareItem(item.id).catch(() => undefined);
        return;
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'AbortError') {
          return;
        }
      }
    }
    await handleCopyShare();
  }, [handleCopyShare, item.description, item.id, item.title, refHandle]);

  return (
    <AicserUi>
      <div className={`discover-detail-actions ${className ?? ''}`}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className="rounded-full"
              aria-label={t('share_link')}
              onClick={() => void handleShare()}
            >
              <Share2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('share_link')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className="rounded-full"
              aria-label={t('copy_link')}
              onClick={() => void handleCopyShare()}
            >
              <Copy />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('copy_link')}</TooltipContent>
        </Tooltip>
      </div>
    </AicserUi>
  );
}

export default DiscoverDetailActions;
