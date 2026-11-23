import React from 'react';
import { Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { MentionTextarea } from '@/components/aicser-ui/mention-textarea';
import { Spinner } from '@/components/aicser-ui/spinner';
import { COMMENT_CHAR_LIMIT } from '../FeedCard/constants';

interface FeedDiscussionComposerProps {
  commentValue: string;
  onCommentValueChange: (value: string) => void;
  onCommentSubmit: () => void;
  commenting: boolean;
  mentionOptions?: { value: string; label: string }[];
}

/** Always-visible comment composer for the Discussion panel. */
const FeedDiscussionComposer: React.FC<FeedDiscussionComposerProps> = ({
  commentValue,
  onCommentValueChange,
  onCommentSubmit,
  commenting,
  mentionOptions,
}) => {
  const t = useTranslations('feed');
  const trimmedLength = commentValue.trim().length;
  const canSubmit = trimmedLength > 0 && trimmedLength <= COMMENT_CHAR_LIMIT && !commenting;

  return (
    <AicserUi>
      <div className="rounded-xl border border-border bg-card p-3">
        <MentionTextarea
          value={commentValue}
          onChange={onCommentValueChange}
          options={mentionOptions ?? []}
          placeholder={t('discussion_placeholder')}
          maxLength={COMMENT_CHAR_LIMIT}
          minRows={2}
          maxRows={6}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey) return;
            event.preventDefault();
            if (canSubmit) onCommentSubmit();
          }}
        />
        <div className="mt-2 flex items-center justify-end gap-3">
          <span className="text-xs font-medium text-muted-foreground">
            {commentValue.length}/{COMMENT_CHAR_LIMIT}
          </span>
          <Button size="sm" disabled={!canSubmit} onClick={onCommentSubmit}>
            {commenting ? <Spinner /> : <Send />}
            {t('discussion_send')}
          </Button>
        </div>
      </div>
    </AicserUi>
  );
};

export default FeedDiscussionComposer;
