import React from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, ThumbsUp } from 'lucide-react';
import type { FeedComment, FeedItem, ReactionType } from '@/services/socialFeedService';
import { formatTimeAgo } from '@/services/socialFeedService';
import { renderTextWithMentions } from '@/components/Feed/MentionText';
import { FeedAuthorAvatar } from '@/components/Feed/FeedAuthorAvatar';
import { COMMENT_CHAR_LIMIT, reactionOptions } from './constants';
import { useTranslations } from 'next-intl';
import { dialog } from '@/lib/ui/dialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { MentionTextarea } from '@/components/aicser-ui/mention-textarea';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { UiText } from '@/lib/i18n/uiText';

interface FeedCardCommentsProps {
  item: FeedItem;
  compact: boolean;
  commentValue: string;
  showCommentBox: boolean;
  showCommentsList: boolean;
  commentTree: FeedComment[];
  loadingComments: boolean;
  expandedComments: boolean;
  hasMoreComments: boolean;
  hasCommentListToggle: boolean;
  replyToCommentId: string | null;
  replyValue: string;
  editingCommentId: string | null;
  editValue: string;
  openCommentReactionId: string | null;
  animatingCommentReactionId: string | null;
  expandedReplyGroups: Record<string, boolean>;
  pendingReply: boolean;
  pendingEdit: boolean;
  pendingCommentReactionId: string | null;
  pendingDeleteCommentId: string | null;
  onCommentValueChange: (value: string) => void;
  onToggleCommentsList: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onToggleAllComments: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onCommentSubmit: () => void;
  onStartEdit: (comment: FeedComment) => void;
  onSaveEdit: (commentId: string) => void;
  onReplySubmit: (commentId: string) => void;
  onToggleReply: (commentId: string) => void;
  onReplyValueChange: (value: string) => void;
  onEditValueChange: (value: string) => void;
  onToggleReplyGroup: (commentId: string) => void;
  onCancelEdit: () => void;
  onCancelReply: () => void;
  onCloseCommentBox: () => void;
  onDeleteComment: (commentId: string) => void;
  onCommentReactionSelect: (commentId: string, reaction: ReactionType) => void;
  onOpenCommentReactionPicker: (commentId: string) => void;
  onScheduleCommentReactionPickerClose: () => void;
  onToggleCommentReactionPicker: (commentId: string) => void;
  stopPropagation: (event: React.MouseEvent<HTMLElement>) => void;
  mentionOptions?: { value: string; label: string }[];
}

const FeedCardComments: React.FC<FeedCardCommentsProps> = ({
  item,
  compact,
  commentValue,
  mentionOptions,
  showCommentBox,
  showCommentsList,
  commentTree,
  loadingComments,
  expandedComments,
  hasMoreComments,
  hasCommentListToggle,
  replyToCommentId,
  replyValue,
  editingCommentId,
  editValue,
  openCommentReactionId,
  animatingCommentReactionId,
  expandedReplyGroups,
  pendingReply,
  pendingEdit,
  pendingCommentReactionId,
  pendingDeleteCommentId,
  onCommentValueChange,
  onToggleCommentsList,
  onToggleAllComments,
  onCommentSubmit,
  onStartEdit,
  onSaveEdit,
  onReplySubmit,
  onToggleReply,
  onReplyValueChange,
  onEditValueChange,
  onToggleReplyGroup,
  onCancelEdit,
  onCancelReply,
  onCloseCommentBox,
  onDeleteComment,
  onCommentReactionSelect,
  onOpenCommentReactionPicker,
  onScheduleCommentReactionPickerClose,
  onToggleCommentReactionPicker,
  stopPropagation,
}) => {
  const t = useTranslations('feed');
  const renderComment = (comment: FeedComment, depth = 0) => {
    const isReplying = replyToCommentId === comment.id;
    const isEditing = editingCommentId === comment.id;
    const isOwnComment = comment.canEdit;
    const replies = comment.replies || [];
    const showAllReplies = expandedReplyGroups[comment.id] || false;
    const visibleReplies = showAllReplies ? replies : replies.slice(0, 2);
    const selectedCommentReaction = comment.userReaction
      ? reactionOptions.find((option) => option.key === comment.userReaction)
      : null;
    const commentReactionLabel = selectedCommentReaction?.label || 'React';

    const reactionPalette: Record<ReactionType, { color: string; softBg: string }> = {
      like: { color: '#1877F2', softBg: 'rgba(24, 119, 242, 0.12)' },
      applause: { color: '#2E8B57', softBg: 'rgba(46, 139, 87, 0.14)' },
      celebrate: { color: '#6F58B0', softBg: 'rgba(111, 88, 176, 0.14)' },
      love: { color: '#D9643A', softBg: 'rgba(217, 100, 58, 0.14)' },
      insightful: { color: '#D9A321', softBg: 'rgba(217, 163, 33, 0.16)' },
      funny: { color: '#18AFC6', softBg: 'rgba(24, 175, 198, 0.14)' },
    };

    const commentReactionBtnClass = comment.userReaction
      ? '!font-semibold'
      : '!text-[var(--ant-color-text-secondary)] hover:!text-[var(--ant-color-text)] hover:!bg-[var(--ant-color-bg-text-hover)]';

    const isCommentReactionAnimating = animatingCommentReactionId === comment.id;
    const isDeleting = pendingDeleteCommentId === comment.id;

    const confirmDelete = () => {
      dialog.confirm({
        title: 'Delete this comment?',
        content: replies.length > 0 ? 'This will delete the comment and its replies.' : 'This action cannot be undone.',
        okText: 'Delete',
        okButtonProps: { danger: true },
        onOk: () => onDeleteComment(comment.id),
      });
    };

    // Capped at depth 1 (not 3) — matches FeedDiscussionComment's flat
    // Twitter/Reddit-style threading: only the first reply level indents,
    // replies-to-replies stay at that same indent instead of marching
    // further right with each additional nesting level.
    const threadClassName =
      depth === 0
        ? 'mt-4'
        : depth === 1
          ? 'mt-3 ml-10 border-l-2 border-[var(--ant-color-border-secondary)] pl-4'
          : 'mt-3 pl-4 border-l-2 border-[var(--ant-color-border-secondary)]';
    const commentClassName = `flex gap-3 relative group ${isDeleting ? 'opacity-50 pointer-events-none' : ''}`;
    const authorLabel = isOwnComment ? 'You' : comment.author.name;
    // Same fix as FeedGridCard/FeedCardHeader/FeedDiscussionComment: comment
    // authors had no click-through to their profile at all.
    const authorProfileHref = comment.author.username
      ? `/discover/author/${encodeURIComponent(comment.author.username.replace(/^@/, ''))}`
      : null;

    return (
      <div key={comment.id} className={threadClassName}>
        <div className={commentClassName}>
          {authorProfileHref ? (
            <Link href={authorProfileHref} onClick={(e) => e.stopPropagation()} className="shrink-0">
              <FeedAuthorAvatar
                author={comment.author}
                size={32}
                className="mt-1 shadow-sm border border-[var(--ant-color-border-secondary)] cursor-pointer"
                initial={authorLabel}
              />
            </Link>
          ) : (
            <FeedAuthorAvatar
              author={comment.author}
              size={32}
              className="shrink-0 mt-1 shadow-sm border border-[var(--ant-color-border-secondary)]"
              initial={authorLabel}
            />
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                {authorProfileHref ? (
                  <Link href={authorProfileHref} onClick={(e) => e.stopPropagation()}>
                    <span className="text-sm font-medium leading-none text-foreground hover:text-primary">
                      {authorLabel}
                    </span>
                  </Link>
                ) : (
                  <span className="text-sm font-medium leading-none text-foreground">
                    {authorLabel}
                  </span>
                )}
                {comment.isPostAuthor && !isOwnComment ? (
                  <span className="bg-[var(--ant-color-primary)] text-white text-[10px] font-bold px-1.5 py-0.5 rounded leading-none tracking-wide">
                    AUTHOR
                  </span>
                ) : null}
                <span className="text-xs leading-none text-muted-foreground">
                  &bull; {formatTimeAgo(comment.createdAt)}
                  {comment.isEdited && <span className="ml-1 italic opacity-70">(edited)</span>}
                </span>
              </div>
            </div>

            {isEditing ? (
              <div className="mt-2 flex flex-col gap-2">
                <Textarea
                  autoFocus
                  value={editValue}
                  onChange={(event) => onEditValueChange(event.target.value)}
                  maxLength={COMMENT_CHAR_LIMIT}
                  rows={2}
                  placeholder="Edit your comment"
                  className="text-sm"
                />
                <div className="flex items-center justify-between mt-1">
                  <span className="text-xs text-muted-foreground">
                    {editValue.length}/{COMMENT_CHAR_LIMIT}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={onCancelEdit} className="text-xs">
                      <UiText s="Cancel" />
                    </Button>
                    <Button
                      size="sm"
                      disabled={pendingEdit}
                      onClick={() => onSaveEdit(comment.id)}
                      className="text-xs"
                    >
                      {pendingEdit ? <Spinner /> : null}
                      <UiText s="Save" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-sm text-[var(--ant-color-text)] leading-relaxed mt-1 break-words">
                {renderTextWithMentions(comment.content)}
              </div>
            )}

            <div className="flex items-center gap-3 mt-1.5">
              <div
                className="feed-card-comment-react-picker relative flex items-center"
                onMouseEnter={() => {
                  if (pendingCommentReactionId !== null) return;
                  onOpenCommentReactionPicker(comment.id);
                }}
                onMouseLeave={onScheduleCommentReactionPickerClose}
              >
                {openCommentReactionId === comment.id ? (
                  <div
                    className="absolute bottom-full mb-1 left-0 bg-[var(--ant-color-bg-elevated)] border border-[var(--ant-color-border-secondary)] shadow-md rounded-full px-1.5 py-1.5 flex gap-1 z-20"
                    role="menu"
                    aria-label="Choose comment reaction"
                  >
                    {reactionOptions.map((option) => (
                      <button
                        key={option.key}
                        type="button"
                        className={`p-1.5 rounded-full transition-all hover:scale-110 ${comment.userReaction === option.key ? 'ring-2 ring-[var(--ant-color-border)] scale-110' : ''}`}
                        style={{
                          color: reactionPalette[option.key].color,
                          backgroundColor:
                            comment.userReaction === option.key ? reactionPalette[option.key].softBg : 'transparent',
                        }}
                        onClick={() => onCommentReactionSelect(comment.id, option.key)}
                        aria-label={option.label}
                        title={option.label}
                        disabled={pendingCommentReactionId === comment.id}
                      >
                        {option.icon}
                      </button>
                    ))}
                  </div>
                ) : null}
                <button
                  type="button"
                  className={`flex items-center gap-1 text-xs font-semibold transition-colors ${commentReactionBtnClass} ${isCommentReactionAnimating ? 'animate-bounce' : ''}`}
                  style={
                    comment.userReaction
                      ? {
                          color: reactionPalette[comment.userReaction].color,
                        }
                      : undefined
                  }
                  onClick={() => onToggleCommentReactionPicker(comment.id)}
                  aria-label={commentReactionLabel}
                >
                  <span className="text-sm flex items-center">{selectedCommentReaction?.icon || <ThumbsUp className="size-3.5" />}</span>
                  <span>{commentReactionLabel}{comment.reactionCount ? ` (${comment.reactionCount})` : ''}</span>
                </button>
              </div>

              <button
                type="button"
                className={`text-xs font-semibold hover:text-[var(--ant-color-text)] transition-colors ${isReplying ? 'text-[var(--ant-color-text)]' : 'text-[var(--ant-color-text-secondary)]'}`}
                onClick={() => onToggleReply(comment.id)}
              >
                <UiText s="Reply" />
              </button>
              {comment.canEdit ? (
                <>
                  <button
                    type="button"
                    className="text-xs font-semibold text-[var(--ant-color-text-secondary)] hover:text-[var(--ant-color-text)] transition-colors"
                    onClick={() => onStartEdit(comment)}
                  >
                    <UiText s="Edit" />
                  </button>
                  <button
                    type="button"
                    className="text-xs font-semibold text-[var(--ant-color-text-secondary)] hover:text-[var(--ant-color-error)] transition-colors disabled:opacity-50"
                    onClick={confirmDelete}
                    disabled={isDeleting}
                  >
                    {isDeleting ? 'Deleting...' : 'Delete'}
                  </button>
                </>
              ) : null}
            </div>

            {isReplying ? (
              <div className="mt-3 flex flex-col gap-2 relative">
                <div className="absolute -left-6 top-0 bottom-0 w-px bg-[var(--ant-color-border-secondary)]" />
                <MentionTextarea
                  autoFocus
                  value={replyValue}
                  onChange={onReplyValueChange}
                  options={mentionOptions ?? []}
                  maxLength={COMMENT_CHAR_LIMIT}
                  minRows={2}
                  maxRows={4}
                  placeholder="Write a reply... use @ to mention a colleague"
                  className="text-sm"
                />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">
                    {replyValue.length}/{COMMENT_CHAR_LIMIT}
                  </span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={onCancelReply}>
                      <UiText s="Cancel" />
                    </Button>
                    <Button
                      size="sm"
                      disabled={pendingReply}
                      onClick={() => onReplySubmit(comment.id)}
                    >
                      {pendingReply ? <Spinner /> : null}
                      <UiText s="Reply" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {replies.length > 0 ? (
          <div className="flex flex-col gap-1 mt-1">
            {visibleReplies.map((reply) => renderComment(reply, depth + 1))}
            {replies.length > 2 ? (
              <button
                type="button"
                className="text-xs font-semibold text-[var(--ant-color-primary)] hover:text-[var(--ant-color-primary-hover)] bg-transparent py-1.5 px-3 rounded-full hover:bg-[var(--ant-color-primary-bg)] transition-colors w-max ml-10 mt-1"
                onClick={() => onToggleReplyGroup(comment.id)}
              >
                {showAllReplies ? 'Hide replies' : `View ${replies.length} replies`}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <AicserUi>
      {showCommentBox && (
        <div
          className="p-4 border-t border-[var(--ant-color-border-secondary)] bg-[var(--ant-color-bg-container)] flex flex-col gap-3"
          onClick={stopPropagation}
        >
          <MentionTextarea
            value={commentValue}
            onChange={onCommentValueChange}
            options={mentionOptions ?? []}
            placeholder={t('discussion_placeholder')}
            maxLength={COMMENT_CHAR_LIMIT}
            minRows={2}
            maxRows={4}
          />
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              {commentValue.length}/{COMMENT_CHAR_LIMIT}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onCloseCommentBox}>
                <UiText s="Cancel" />
              </Button>
              <Button onClick={onCommentSubmit}>
                <UiText s="Post" />
              </Button>
            </div>
          </div>
        </div>
      )}

      {hasCommentListToggle && (
        <button
          type="button"
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-[var(--ant-color-text-secondary)] hover:text-[var(--ant-color-text)] transition-colors"
          onClick={onToggleCommentsList}
        >
          {showCommentsList ? (
            <ChevronUp className="size-3 opacity-70" />
          ) : (
            <ChevronDown className="size-3 opacity-70" />
          )}
          <span>{showCommentsList ? 'Hide comments' : `View comments (${item.metrics.comments})`}</span>
        </button>
      )}

      {showCommentsList && (commentTree.length > 0 || (compact && item.metrics.comments > 0)) && (
        <div
          className={`flex flex-col border-t border-[var(--ant-color-border-secondary)] ${compact ? 'px-4 pb-4' : 'px-6 pb-6'}`}
          onClick={stopPropagation}
        >
          {commentTree.map((comment) => renderComment(comment))}
          {compact && loadingComments && (
            <div className="text-center py-6 text-sm text-[var(--ant-color-text-secondary)] font-medium flex items-center justify-center gap-2">
              <div className="w-4 h-4 border-2 border-[var(--ant-color-primary)] border-t-transparent rounded-full animate-spin"></div>{' '}
              <UiText s="Loading comments..." />
            </div>
          )}
          {compact && (hasMoreComments || expandedComments) && (
            <button
              type="button"
              className="mt-4 mx-auto block text-sm font-semibold text-[var(--ant-color-primary)] hover:text-[var(--ant-color-primary-hover)] bg-transparent py-2 px-4 rounded-full hover:bg-[var(--ant-color-primary-bg)] transition-colors"
              onClick={onToggleAllComments}
            >
              {expandedComments ? 'Show fewer comments' : `Show all comments (${item.metrics.comments})`}
            </button>
          )}
          {compact && !loadingComments && commentTree.length === 0 && item.metrics.comments > 0 && (
            <button
              type="button"
              className="mt-4 mx-auto block text-sm font-semibold text-[var(--ant-color-primary)] hover:text-[var(--ant-color-primary-hover)] bg-transparent py-2 px-4 rounded-full hover:bg-[var(--ant-color-primary-bg)] transition-colors"
              onClick={onToggleAllComments}
            >
              <UiText s="Show comments (" />{item.metrics.comments})
            </button>
          )}
        </div>
      )}
    </AicserUi>
  );
};

export default FeedCardComments;
