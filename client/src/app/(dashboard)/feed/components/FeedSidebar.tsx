'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Eye,
  FolderOpen,
  Heart,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Save,
  Trash2,
  Trophy,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { AssetType, FeedSidebarData, LeaderboardSortBy, LeaderboardTimeRange } from '@/services/socialFeedService';
import { socialFeedService } from '@/services/socialFeedService';
import { useTranslations } from 'next-intl';
import { formatApiValidationError } from '@/utils/validationErrorMessage';
import { useQueryClient } from '@tanstack/react-query';
import { FeedAuthorAvatar } from '@/components/Feed/FeedAuthorAvatar';
import { useFeedAuthorDisplay } from '@/components/Feed/useFeedAuthorDisplay';
import { dialog } from '@/lib/ui/dialog';
import { notify as message } from '@/lib/ui/notify';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

function SidebarAuthorLabel({ author }: { author: { id?: string; name: string; username?: string | null; avatarUrl?: string | null } }) {
  const { name } = useFeedAuthorDisplay(author);
  return (
    <span className="truncate text-sm font-semibold text-foreground hover:text-primary">
      {name}
    </span>
  );
}

const SYNTHETIC_COLLECTION_IDS = new Set(['saved-items', 'commented-items']);

interface FeedSidebarProps {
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
  showRecommended?: boolean;
  onCollectionsChanged?: () => void;
}

function SideCard({ title, extra, children }: { title: React.ReactNode; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="gap-0 overflow-hidden rounded-lg border bg-card py-0 shadow-none">
      <div className="flex flex-row items-center justify-between gap-2 border-b px-4 py-3">
        <span className="text-sm font-medium text-foreground">{title}</span>
        {extra}
      </div>
      <CardContent className="p-0">{children}</CardContent>
    </Card>
  );
}

const FeedSidebar: React.FC<FeedSidebarProps> = ({
  data,
  loading = false,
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
  showRecommended = true,
  onCollectionsChanged,
}) => {
  const t = useTranslations('feed');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [activeCollection, setActiveCollection] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshCollections = () => {
    onCollectionsChanged?.();
    void queryClient.invalidateQueries({ queryKey: ['feed', 'sidebar'] });
  };

  const openCollection = (collectionId: string) => {
    if (collectionId === 'saved-items') {
      router.push('/feed/saved');
      return;
    }
    if (collectionId === 'commented-items') {
      router.push('/feed/comments');
      return;
    }
    router.push(`/feed/collections/${collectionId}`);
  };

  const handleCreate = async () => {
    const name = draftName.trim();
    if (!name) return;
    setBusy(true);
    try {
      await socialFeedService.createCollection({ name });
      message.success(t('collection_created'));
      setCreateOpen(false);
      setDraftName('');
      refreshCollections();
    } catch (err) {
      message.error(formatApiValidationError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async () => {
    if (!activeCollection) return;
    const name = draftName.trim();
    if (!name) return;
    setBusy(true);
    try {
      await socialFeedService.updateCollection(activeCollection.id, { name });
      message.success(t('collection_renamed'));
      setRenameOpen(false);
      setActiveCollection(null);
      refreshCollections();
    } catch (err) {
      message.error(formatApiValidationError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCollection = (collection: { id: string; name: string }) => {
    dialog.confirm({
      title: t('collection_delete_title', { name: collection.name }),
      content: t('collection_delete_body'),
      okText: t('collection_delete'),
      okType: 'danger',
      onOk: async () => {
        try {
          await socialFeedService.deleteCollection(collection.id);
          message.success(t('collection_deleted'));
          refreshCollections();
        } catch (err) {
          message.error(formatApiValidationError(err));
          throw err;
        }
      },
    });
  };

  const trendIcon = (trend: 'up' | 'down' | 'new' | 'stable') => {
    if (trend === 'up') return <ArrowUp className="size-3 text-green-600" />;
    if (trend === 'down') return <ArrowDown className="size-3 text-destructive" />;
    if (trend === 'new')
      return (
        <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-amber-700">
          {t('trend_badge_new')}
        </span>
      );
    return (
      <span className="rounded bg-muted px-2 py-0.5 text-[10px] font-bold tracking-wider text-muted-foreground">
        {t('trend_badge_stable')}
      </span>
    );
  };

  const getRankStyles = (rank: number) => {
    const base = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold';
    if (rank === 1) return `${base} bg-gradient-to-br from-yellow-300 to-yellow-500 text-white shadow-sm`;
    if (rank === 2) return `${base} bg-gradient-to-br from-gray-200 to-gray-400 text-white shadow-sm`;
    if (rank === 3) return `${base} bg-gradient-to-br from-orange-200 to-orange-400 text-white shadow-sm`;
    return `${base} border bg-muted text-muted-foreground`;
  };

  const formatActivityAction = (action: string) => {
    const key = `activity_action_${action}`;
    try {
      const label = t(key as 'latest_activity');
      if (label && label !== key) return label;
    } catch {
      // fall through
    }
    return action.replace(/_/g, ' ');
  };

  const nameField = (onSubmit: () => void) => (
    <Input
      autoFocus
      value={draftName}
      onChange={(e) => setDraftName(e.target.value)}
      placeholder={t('collection_name_placeholder')}
      maxLength={80}
      onKeyDown={(e) => {
        if (e.key === 'Enter') void onSubmit();
      }}
    />
  );

  return (
    <AicserUi>
    <div className="sticky top-4 flex w-full flex-col gap-4">
      <SideCard title={t('top_leaderboard')}>
        <div className="flex flex-wrap gap-1.5 border-b bg-muted/40 p-3">
          <NativeSelect size="sm" className="min-w-[100px]" aria-label={t('today')} value={timeRange} onChange={(e) => onChangeTimeRange(e.target.value as LeaderboardTimeRange)}>
            <NativeSelectOption value="today">{t('today')}</NativeSelectOption>
            <NativeSelectOption value="week">{t('this_week')}</NativeSelectOption>
            <NativeSelectOption value="month">{t('this_month')}</NativeSelectOption>
            <NativeSelectOption value="all">{t('all_time')}</NativeSelectOption>
          </NativeSelect>
          <NativeSelect size="sm" className="min-w-[110px]" aria-label={t('all_types')} value={contentType} onChange={(e) => onChangeContentType(e.target.value as AssetType | 'all')}>
            <NativeSelectOption value="all">{t('all_types')}</NativeSelectOption>
            <NativeSelectOption value="dashboard">{t('dashboards_type')}</NativeSelectOption>
            <NativeSelectOption value="chart">{t('charts_type')}</NativeSelectOption>
            <NativeSelectOption value="insight">{t('insights_type')}</NativeSelectOption>
          </NativeSelect>
          <NativeSelect size="sm" className="min-w-[120px]" aria-label={t('sort_promoted')} value={sortBy} onChange={(e) => onChangeSortBy(e.target.value as LeaderboardSortBy)}>
            <NativeSelectOption value="popular">{t('sort_promoted')}</NativeSelectOption>
            <NativeSelectOption value="voted">{t('sort_most_voted')}</NativeSelectOption>
            <NativeSelectOption value="viewed">{t('sort_most_viewed')}</NativeSelectOption>
            <NativeSelectOption value="discussed">{t('sort_discussed')}</NativeSelectOption>
          </NativeSelect>
        </div>
        {loading ? (
          <div className="flex justify-center p-8"><Spinner /></div>
        ) : (data.leaderboard ?? []).length === 0 ? (
          <div className="p-8">
            <Empty description={t('no_leaderboard_data')} />
          </div>
        ) : (
          <div>
            {(data.leaderboard ?? []).map((item) => (
              <div
                key={item.postId}
                className="group flex cursor-pointer flex-col gap-3 border-b p-4 transition-colors last:border-0 hover:bg-muted/80"
                onClick={() => onOpenItem(item.postId)}
              >
                <div className="flex items-start gap-3">
                  <div className={getRankStyles(item.rank)}>{item.rank}</div>
                  <div className="min-w-0 flex-1">
                    <h4 className="mb-1 line-clamp-2 text-sm font-semibold leading-tight text-foreground">{item.title}</h4>
                    <p className="truncate text-xs text-muted-foreground">{item.creator.name}</p>
                  </div>
                  <div className="shrink-0 pt-0.5">{trendIcon(item.trend)}</div>
                </div>
                <div className="mt-1 flex items-center justify-between pl-10">
                  <div className="flex items-center gap-4 text-xs font-medium text-muted-foreground">
                    <span className="flex items-center gap-1.5" title={t('sidebar_tooltip_views')}><Eye className="size-3.5" /> {item.viewCount}</span>
                    <span className="flex items-center gap-1.5" title={t('sidebar_tooltip_likes')}><Heart className="size-3.5" /> {item.voteCount}</span>
                    <span className="flex items-center gap-1.5" title={t('sidebar_tooltip_comments')}><MessageSquare className="size-3.5" /> {item.commentCount}</span>
                  </div>
                  <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                    <Button size="icon-sm" variant="ghost" aria-label={t('sidebar_tooltip_likes')} onClick={(e) => { e.stopPropagation(); onLikeItem(item.postId); }}><Heart /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label={t('sidebar_tooltip_likes')} onClick={(e) => { e.stopPropagation(); onSaveItem(item.postId); }}><Save /></Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </SideCard>

      {showRecommended && (data.recommended ?? []).length > 0 && (
        <SideCard title={t('recommended_for_you')}>
          {(data.recommended ?? []).map((entry) => (
            <div
              key={entry.postId}
              className="flex cursor-pointer flex-col gap-1 border-b p-4 transition-colors last:border-0 hover:bg-muted"
              onClick={() => onOpenItem(entry.postId)}
            >
              <span className="line-clamp-2 text-sm font-medium text-foreground">{entry.title}</span>
              <span className="text-xs text-muted-foreground">{entry.creator.name}</span>
            </div>
          ))}
        </SideCard>
      )}

      <SideCard title={t('top_contributors')}>
        {(data.topContributors ?? []).length === 0 ? (
          <div className="p-4 text-muted-foreground">{t('no_contributor_data')}</div>
        ) : (data.topContributors ?? []).map((entry, index) => {
          const authorProfileHref = entry.author.username
            ? `/discover/author/${encodeURIComponent(entry.author.username.replace(/^@/, ''))}`
            : null;
          const avatar = (
            <FeedAuthorAvatar
              author={entry.author}
              size={32}
              className={`shrink-0 bg-blue-100 text-primary ${authorProfileHref ? 'cursor-pointer' : ''}`}
            />
          );
          const name = authorProfileHref ? (
            <Link href={authorProfileHref}><SidebarAuthorLabel author={entry.author} /></Link>
          ) : (
            <SidebarAuthorLabel author={entry.author} />
          );
          return (
            <div key={entry.author.id ?? index} className="flex items-center gap-3 border-b p-4 transition-colors last:border-0 hover:bg-muted">
              {authorProfileHref ? <Link href={authorProfileHref}>{avatar}</Link> : avatar}
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 flex items-center justify-between">
                  {name}
                  {index < 3 && (
                    <Trophy className={`size-3.5 ${index === 0 ? 'text-yellow-500' : index === 1 ? 'text-muted-foreground' : 'text-orange-400'}`} />
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {entry.contributionCount} · {entry.engagementScore}
                </div>
              </div>
            </div>
          );
        })}
      </SideCard>

      <SideCard
        title={t('collections')}
        extra={
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('collection_create')}
                onClick={(e) => {
                  e.stopPropagation();
                  setDraftName('');
                  setCreateOpen(true);
                }}
              >
                <Plus />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('collection_create')}</TooltipContent>
          </Tooltip>
        }
      >
        {(data.collections ?? []).length === 0 ? (
          <div className="p-4 text-muted-foreground">{t('no_collections')}</div>
        ) : (data.collections ?? []).map((collection) => {
          const isUserCollection = !SYNTHETIC_COLLECTION_IDS.has(collection.id);
          return (
            <div key={collection.id} className="group flex items-center gap-2 border-b p-3 transition-colors last:border-0 hover:bg-muted">
              <div className="flex min-w-0 flex-1 cursor-pointer items-center gap-3" onClick={() => openCollection(collection.id)}>
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg shadow-sm"
                  style={{ backgroundColor: `${collection.color}15`, color: collection.color }}
                >
                  <FolderOpen className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-foreground transition-colors group-hover:text-primary">{collection.name}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{t('collections_n_items', { count: collection.count })}</div>
                </div>
              </div>
              {isUserCollection ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label={t('collection_manage')}><MoreHorizontal /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => {
                      setActiveCollection({ id: collection.id, name: collection.name });
                      setDraftName(collection.name);
                      setRenameOpen(true);
                    }}>
                      <Pencil />{t('collection_rename')}
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => handleDeleteCollection({ id: collection.id, name: collection.name })}>
                      <Trash2 />{t('collection_delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          );
        })}
      </SideCard>

      <Card className="gap-0 overflow-hidden rounded-lg border bg-card py-0 shadow-none">
        <div className="border-b px-4 py-3">
          <span className="text-sm font-medium text-foreground">{t('trending_tags')}</span>
        </div>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {(data.trendingTags ?? []).map((tag) => (
              <div
                key={tag.tag}
                role="button"
                tabIndex={0}
                className="flex cursor-pointer items-center gap-1.5 rounded-full border bg-muted px-3 py-1.5 text-sm transition-colors hover:bg-accent"
                onClick={() => onTagClick?.(tag.tag)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onTagClick?.(tag.tag);
                  }
                }}
              >
                <span className="font-medium text-muted-foreground">#{tag.tag}</span>
                <span className="rounded-full border bg-card px-1.5 text-xs text-muted-foreground">{tag.count}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <SideCard title={t('latest_activity')}>
        {(data.activity ?? []).slice(0, 6).map((activity, index) => {
          const actorProfileHref = activity.actor.username
            ? `/discover/author/${encodeURIComponent(activity.actor.username.replace(/^@/, ''))}`
            : null;
          const actorAvatar = (
            <FeedAuthorAvatar
              author={activity.actor}
              size={28}
              className={`mt-0.5 shrink-0 bg-muted text-muted-foreground ${actorProfileHref ? 'cursor-pointer' : ''}`}
            />
          );
          return (
            <div
              key={`${activity.postId ?? 'activity'}-${index}`}
              className="flex cursor-pointer items-start gap-3 border-b p-4 transition-colors last:border-0 hover:bg-muted"
              role="button"
              tabIndex={0}
              onClick={() => activity.postId && onOpenItem(activity.postId)}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && activity.postId) {
                  e.preventDefault();
                  onOpenItem(activity.postId);
                }
              }}
            >
              {actorProfileHref ? (
                <Link href={actorProfileHref} onClick={(e) => e.stopPropagation()}>{actorAvatar}</Link>
              ) : actorAvatar}
              <div className="min-w-0 flex-1">
                <p className="m-0 line-clamp-2 text-sm leading-snug text-muted-foreground">
                  <span className="font-medium text-foreground">{activity.actor.name}</span>{' '}
                  {formatActivityAction(activity.action)}
                  <span className="text-foreground"> · {activity.title}</span>
                </p>
                <div className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Clock className="size-3" />
                  <span>{activity.time}</span>
                </div>
              </div>
            </div>
          );
        })}
      </SideCard>

      <Dialog open={createOpen} onOpenChange={(open) => { if (!open) setCreateOpen(false); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('collection_create')}</DialogTitle></DialogHeader>
          {createOpen ? nameField(handleCreate) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>{t('cancel')}</Button>
            <Button disabled={busy} onClick={() => void handleCreate()}>{busy ? <Spinner /> : null}{t('collection_create')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={renameOpen} onOpenChange={(open) => { if (!open) { setRenameOpen(false); setActiveCollection(null); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('collection_rename')}</DialogTitle></DialogHeader>
          {renameOpen ? nameField(handleRename) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRenameOpen(false); setActiveCollection(null); }}>{t('cancel')}</Button>
            <Button disabled={busy} onClick={() => void handleRename()}>{busy ? <Spinner /> : null}{t('collection_rename')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </AicserUi>
  );
};

export default FeedSidebar;
