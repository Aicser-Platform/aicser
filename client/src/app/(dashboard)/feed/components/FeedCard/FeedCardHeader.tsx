import React from 'react';
import Link from 'next/link';
import { Check, MoreHorizontal, UserPlus } from 'lucide-react';
import type { FeedItem } from '@/services/socialFeedService';
import { formatTimeAgo } from '@/services/socialFeedService';
import { useFeedAuthorDisplay } from '@/components/Feed/useFeedAuthorDisplay';
import { approvalColors, visibilityColors } from './constants';
import { useTranslations } from 'next-intl';
import { dialog } from '@/lib/ui/dialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/aicser-ui/avatar';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

const UPDATE_THRESHOLD_MS = 5 * 60 * 1000;

interface FeedCardHeaderProps {
  item: FeedItem;
  visibilityLabel: string;
  canFollow: boolean;
  isFollowingAuthor: boolean;
  followPending?: boolean;
  deletePending?: boolean;
  onToggleFollow?: () => void;
  onOpenPost?: () => void;
  onCopyLink?: () => void;
  onDeletePost?: () => void;
  onEditPost?: () => void;
  /** Link author name to public profile, e.g. `/discover/author`. */
  authorProfileBasePath?: string;
  /** Grid-card header: smaller avatar, author title in place of the visibility tag. */
  compact?: boolean;
}

function badgeVariant(color: string): 'default' | 'secondary' | 'outline' | 'warning' | 'destructive' {
  if (color === 'red') return 'destructive';
  if (color === 'gold' || color === 'warning') return 'warning';
  if (color === 'green' || color === 'blue' || color === 'geekblue' || color === 'cyan') return 'default';
  return 'secondary';
}

const FeedCardHeader: React.FC<FeedCardHeaderProps> = ({
  item,
  visibilityLabel,
  canFollow,
  isFollowingAuthor,
  followPending = false,
  deletePending = false,
  onToggleFollow,
  onOpenPost,
  onCopyLink,
  onDeletePost,
  onEditPost,
  authorProfileBasePath,
  compact = false,
}) => {
  const t = useTranslations('feed');
  const { avatarUrl: authorAvatarUrl, name: authorName } = useFeedAuthorDisplay(item.author);
  const publishedAtMs = new Date(item.publishedAt).getTime();
  const lastActivityAtMs = new Date(item.lastActivityAt).getTime();
  const hasUpdates =
    Number.isFinite(publishedAtMs) &&
    Number.isFinite(lastActivityAtMs) &&
    lastActivityAtMs - publishedAtMs > UPDATE_THRESHOLD_MS;
  const activityTime = formatTimeAgo(hasUpdates ? item.lastActivityAt : item.publishedAt);
  const authorProfileHref =
    authorProfileBasePath && item.author.username
      ? `${authorProfileBasePath}/${encodeURIComponent(item.author.username.replace(/^@/, ''))}`
      : null;
  const handleStopPropagation = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
  };

  const authorTitle = item.author.title?.trim();
  const showAuthorTitle = compact && Boolean(authorTitle);
  const followLabel = isFollowingAuthor ? t('unfollow_author') : t('follow_author');

  const avatar = (
    <Avatar className={`bg-primary/10 font-medium text-primary ${compact ? 'size-8' : 'size-9'}`}>
      {authorAvatarUrl ? <AvatarImage src={authorAvatarUrl} alt="" /> : null}
      <AvatarFallback>{authorName.charAt(0).toUpperCase()}</AvatarFallback>
    </Avatar>
  );

  const confirmDelete = () => {
    dialog.confirm({
      title: t('delete_post_confirm_title'),
      content: t('delete_post_confirm_content'),
      okText: t('delete'),
      okType: 'danger',
      cancelText: t('cancel'),
      onOk: () => onDeletePost?.(),
    });
  };

  return (
    <AicserUi>
      <div className={`flex items-start justify-between border-b border-border ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
        <div className="flex items-center gap-2.5">
          {authorProfileHref ? (
            <Link href={authorProfileHref} onClick={handleStopPropagation} className="shrink-0">
              {avatar}
            </Link>
          ) : (
            avatar
          )}
          <div className="flex min-w-0 flex-col">
            {authorProfileHref ? (
              <Link href={authorProfileHref} onClick={handleStopPropagation} className="truncate">
                <span className="text-sm font-medium leading-tight text-foreground hover:text-primary">{authorName}</span>
              </Link>
            ) : (
              <span className="truncate text-sm font-medium leading-tight text-foreground">{authorName}</span>
            )}
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {showAuthorTitle ? <span className="truncate">{authorTitle}</span> : null}
              {showAuthorTitle ? <span className="opacity-40">&bull;</span> : null}
              <span title={new Date(hasUpdates ? item.lastActivityAt : item.publishedAt).toLocaleString()}>{activityTime}</span>
              {item.isEdited && <span className="italic opacity-70">{t('edited_label')}</span>}
              {!showAuthorTitle && (
                <>
                  <span className="opacity-40">&bull;</span>
                  <Badge variant={badgeVariant(visibilityColors[item.visibility])} className="px-1.5 text-[10px] leading-none">
                    {visibilityLabel}
                  </Badge>
                </>
              )}
              {hasUpdates && (
                <Badge variant="outline" className="text-[11px] font-medium tracking-wide">
                  {t('updated')}
                </Badge>
              )}
              {item.approvalStatus !== 'approved' && (
                <Badge variant={badgeVariant(approvalColors[item.approvalStatus])} className="text-[11px] font-medium tracking-wide">
                  {item.approvalStatus}
                </Badge>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {canFollow && compact && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={followLabel}
                  className="text-muted-foreground hover:text-primary"
                  disabled={followPending || deletePending}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleFollow?.();
                  }}
                >
                  {followPending ? <Spinner /> : isFollowingAuthor ? <Check className="text-primary" /> : <UserPlus />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{followLabel}</TooltipContent>
            </Tooltip>
          )}
          {canFollow && !compact && (
            <Button
              size="sm"
              variant="outline"
              className="rounded-full px-3 text-xs font-semibold"
              disabled={followPending || deletePending}
              onClick={(event) => {
                event.stopPropagation();
                onToggleFollow?.();
              }}
            >
              {followPending ? <Spinner /> : null}
              {isFollowingAuthor ? t('scope_following') : t('follow_button_plus')}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground"
                disabled={deletePending}
                onClick={handleStopPropagation}
                aria-label={t('more_options')}
              >
                <MoreHorizontal className="rotate-90" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[160px]" onClick={(event) => event.stopPropagation()}>
              <DropdownMenuItem onSelect={() => onOpenPost?.()}>{t('open_post')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onCopyLink?.()}>{t('copy_link')}</DropdownMenuItem>
              {canFollow ? (
                <DropdownMenuItem onSelect={() => onToggleFollow?.()}>{followLabel}</DropdownMenuItem>
              ) : null}
              {onEditPost ? <DropdownMenuItem onSelect={() => onEditPost()}>{t('edit_post')}</DropdownMenuItem> : null}
              {onDeletePost ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={confirmDelete}>
                    {t('delete_post')}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </AicserUi>
  );
};

export default FeedCardHeader;
