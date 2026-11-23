'use client';

export const dynamic = 'force-dynamic';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/aicser-ui/avatar';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import FeedGridCard from '@/app/(dashboard)/feed/components/FeedGridCard';
import FeedCardSkeleton from '@/app/(dashboard)/feed/components/FeedCardSkeleton';
import {
  socialFeedService,
  type FeedItem,
  type PublicAuthorProfile,
  type ReactionType,
} from '@/services/socialFeedService';
import { useAuthStore } from '@/stores/useAuthStore';
import { useFeedInteractions } from '@/hooks/feed/useFeedInteractions';

const PAGE_SIZE = 10;

export default function DiscoverAuthorPage() {
  const t = useTranslations('discover');
  const tf = useTranslations('feed');
  const router = useRouter();
  const params = useParams<{ username: string }>();
  const username = typeof params?.username === 'string' ? params.username.replace(/^@/, '') : '';
  const { isAuthenticated } = useAuthStore();
  const [following, setFollowing] = useState(false);
  const [followPending, setFollowPending] = useState(false);

  const [profile, setProfile] = useState<PublicAuthorProfile | null>(null);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const {
    pendingInteractions,
    handleReact,
    handleSave,
    handleToggleFollow,
    handleDeleteItem,
  } = useFeedInteractions(items, setItems);

  const handleAuthReact = useCallback(
    (itemId: string, reaction: ReactionType) => {
      if (!isAuthenticated) {
        return;
      }
      return handleReact(itemId, reaction);
    },
    [isAuthenticated, handleReact]
  );

  const handleAuthSave = useCallback(
    (itemId: string) => {
      if (!isAuthenticated) {
        return;
      }
      return handleSave(itemId);
    },
    [isAuthenticated, handleSave]
  );

  const loadProfile = useCallback(
    async (offset: number, append: boolean) => {
      if (!username) return;
      if (offset === 0) setLoading(true);
      else {
        if (loadingMore) return;
        setLoadingMore(true);
      }
      try {
        const res = await socialFeedService.getPublicAuthorProfile(username, {
          limit: PAGE_SIZE,
          offset,
        });
        setProfile(res);
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setHasMore(offset + res.items.length < res.total);
        setFollowing(Boolean(res.isFollowing));
      } catch {
        if (!append) {
          setProfile(null);
          setItems([]);
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [username, loadingMore]
  );

  useEffect(() => {
    void loadProfile(0, false);
  }, [loadProfile]);

  useEffect(() => {
    if (!hasMore || loading || loadingMore) return;
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadProfile(items.length, true);
        }
      },
      { rootMargin: '400px 0px', threshold: 0.01 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, items.length, loadProfile]);

  if (loading) {
    return (
      <AicserUi>
        <div className="flex justify-center py-10">
          <Spinner className="size-8" />
        </div>
      </AicserUi>
    );
  }

  if (!profile) {
    return (
      <AicserUi>
        <Empty description={t('author_not_found')} action={<Button variant="outline" onClick={() => router.push('/discover')}>{t('back_to_discover')}</Button>} />
      </AicserUi>
    );
  }

  return (
    <AicserUi>
    <>
      <Button
        variant="ghost"
        className="discover-detail-back-btn mb-4"
        onClick={() => router.push('/discover')}
      >
        <ArrowLeft />
        {t('back_to_discover')}
      </Button>

      <section className="discover-author-hero">
        <Avatar className="size-14">
          {profile.author.avatarUrl ? <AvatarImage src={profile.author.avatarUrl} alt={profile.author.name} /> : null}
          <AvatarFallback>{profile.author.name.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div>
          <h1 className="discover-author-name">{profile.author.name}</h1>
          {profile.author.username ? (
            <p className="discover-author-handle">@{profile.author.username}</p>
          ) : null}
          {profile.author.title ? (
            <p className="discover-author-title">{profile.author.title}</p>
          ) : null}
          {profile.author.bio ? (
            <p className="discover-author-bio">{profile.author.bio}</p>
          ) : null}
          <div className="discover-author-stats">
            <span>{t('author_posts', { count: profile.stats.post_count })}</span>
            <span>{t('author_views', { count: profile.stats.total_views })}</span>
            <span>{t('author_followers', { count: profile.stats.follower_count })}</span>
          </div>
          {!isAuthenticated ? (
            <Link href={`/login?next=${encodeURIComponent(`/discover/author/${username}`)}`}>
              <Button className="mt-3">
                {t('follow_sign_in')}
              </Button>
            </Link>
          ) : profile.author.id ? (
            <Button
              variant={following ? 'outline' : 'default'}
              className="mt-3"
              disabled={followPending}
              onClick={() => {
                setFollowPending(true);
                void socialFeedService
                  .toggleFollowAuthor(profile.author.id)
                  .then((res) => {
                    setFollowing(res.isFollowing);
                  })
                  .finally(() => setFollowPending(false));
              }}
            >
              {followPending ? <Spinner /> : null}
              {following ? tf('scope_following') : tf('follow_button_plus')}
            </Button>
          ) : null}
        </div>
      </section>

      {items.length === 0 ? (
        <Empty description={t('author_empty')} />
      ) : (
        <div>
          <div className="discover-feed-list">
            {items.map((item) => (
              <FeedGridCard
                key={item.id}
                item={item}
                maxPreviews={3}
                detailBasePath="/discover"
                onReact={handleAuthReact}
                onSave={handleAuthSave}
                onToggleFollow={isAuthenticated ? handleToggleFollow : undefined}
                onDeleteItem={isAuthenticated ? handleDeleteItem : undefined}
                interactionState={pendingInteractions[item.id]}
              />
            ))}
          </div>
          {loadingMore && (
            <div className="mt-6 flex flex-col gap-6">
              <FeedCardSkeleton compact />
            </div>
          )}
          <div ref={sentinelRef} className="h-8 w-full" aria-hidden="true" />
          {!hasMore && items.length > 0 && (
            <div className="flex items-center justify-center py-8 text-xs text-[var(--ant-color-text-tertiary)]">
              <span className="h-px flex-1 bg-[var(--ant-color-border-secondary)]" />
              <span className="px-4 font-medium">{t('all_caught_up')}</span>
              <span className="h-px flex-1 bg-[var(--ant-color-border-secondary)]" />
            </div>
          )}
        </div>
      )}
    </>
    </AicserUi>
  );
}
