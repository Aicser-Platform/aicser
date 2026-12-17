'use client';

import React from 'react';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useFeedAuthorDisplay } from '@/components/Feed/useFeedAuthorDisplay';
import type { FeedAuthorIdentity } from '@/components/Feed/resolveFeedAuthorDisplay';
import { cn } from '@/lib/ui/utils';

type FeedAuthorAvatarProps = {
  author?: FeedAuthorIdentity | null;
  size?: number;
  className?: string;
  /** Override initial letter (e.g. when label is "You"). */
  initial?: string;
};

/** Avatar that stays in sync with the live profile for the signed-in author (Aicser UI: inside an `.aicser-ui` scope). */
export function FeedAuthorAvatar({ author, size = 32, className, initial }: FeedAuthorAvatarProps) {
  const { avatarUrl, name } = useFeedAuthorDisplay(author);
  return (
    <UserAvatar id={author?.id} name={name || initial} src={avatarUrl ?? null} size={size} className={className} />
  );
}
