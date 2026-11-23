'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { socialFeedService, type FeedNotificationItem } from '@/services/socialFeedService';
import { formatTimeAgo } from '@/services/socialFeedService';

export function DiscoverNotifications() {
  const t = useTranslations('discover');
  const [items, setItems] = useState<FeedNotificationItem[]>([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await socialFeedService.getFeedNotifications({ unreadOnly: true, limit: 12 });
      setItems(res.items);
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  const unread = items.filter((n) => !n.isRead).length;

  const labelFor = (n: FeedNotificationItem) => {
    const name = n.actor?.name || t('someone');
    if (n.type === 'publish') return t('notif_publish', { name });
    if (n.type === 'follow') return t('notif_follow', { name });
    if (n.type === 'comment') return t('notif_comment', { name });
    if (n.type === 'reaction') return t('notif_reaction', { name });
    if (n.type === 'share') return t('notif_share', { name });
    return t('notif_default', { name });
  };

  return (
    <AicserUi>
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void load();
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t('notifications')} className="relative">
            <Bell />
            {unread > 0 ? (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] text-white">
                {unread}
              </span>
            ) : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="discover-notif-dropdown w-72">
          {items.length ? items.map((n) => (
            <DropdownMenuItem key={n.id} asChild>
              <Link
                href={n.postId ? `/discover/${n.postId}` : '/feed'}
                className="discover-notif-item"
                onClick={() => {
                  void socialFeedService.markNotificationRead(n.id).then(() => void load());
                }}
              >
                <span className="discover-notif-text">{labelFor(n)}</span>
                <span className="discover-notif-time">{formatTimeAgo(n.createdAt)}</span>
              </Link>
            </DropdownMenuItem>
          )) : (
            <Empty description={t('notif_empty')} />
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </AicserUi>
  );
}

export default DiscoverNotifications;
