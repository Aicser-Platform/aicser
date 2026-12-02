'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { FeedItem } from '@/services/socialFeedService';
import { useFeedAuthorDisplay } from '@/components/Feed/useFeedAuthorDisplay';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/aicser-ui/avatar';

type FeedDetailBylineProps = {
  item: FeedItem;
  visibilityLabel: string;
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * LinkedIn-style identity line: who posted, audience, when.
 * Engagement lives in the action bar under the canvas, not here.
 */
const FeedDetailByline: React.FC<FeedDetailBylineProps> = ({ item, visibilityLabel }) => {
  const t = useTranslations('feed');
  const { avatarUrl: authorAvatarUrl, name: authorName } = useFeedAuthorDisplay(item.author);
  const authorProfileHref = item.author.username
    ? `/discover/author/${encodeURIComponent(item.author.username.replace(/^@/, ''))}`
    : null;
  const handle = item.author.username ? `@${item.author.username.replace(/^@/, '')}` : null;

  const nameBlock = (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar size="sm" className="shrink-0 bg-primary/10 text-xs font-semibold text-primary">
        {authorAvatarUrl ? <AvatarImage src={authorAvatarUrl} alt="" /> : null}
        <AvatarFallback>{authorName.charAt(0).toUpperCase()}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 truncate">
        <span className="text-sm font-medium">{authorName}</span>
        {handle ? <span className="ml-1.5 text-xs text-muted-foreground">{handle}</span> : null}
      </span>
    </span>
  );

  return (
    <AicserUi>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        {authorProfileHref ? (
          <Link href={authorProfileHref} className="min-w-0 hover:text-primary">
            {nameBlock}
          </Link>
        ) : (
          nameBlock
        )}
        <span aria-hidden>·</span>
        <span>{visibilityLabel}</span>
        <span aria-hidden>·</span>
        <span>{formatDate(item.publishedAt)}</span>
        {item.isEdited && item.editedAt ? (
          <>
            <span aria-hidden>·</span>
            <span>
              {t('edited_label_short')} {formatDate(item.editedAt)}
            </span>
          </>
        ) : null}
      </div>
    </AicserUi>
  );
};

export default FeedDetailByline;
