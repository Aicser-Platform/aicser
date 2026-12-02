import React from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { MentionTextarea } from '@/components/aicser-ui/mention-textarea';
import { Spinner } from '@/components/aicser-ui/spinner';

interface FeedPostEditBoxProps {
  compact: boolean;
  value: string;
  onChange: (value: string) => void;
  mentionOptions: { value: string; label: string }[];
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}

/** Inline edit box for a pure-text post's own content, swapped in for
 * FeedCardBody while editing — same shape as the comment inline-edit UI
 * (mention input + Save/Cancel), just at post scale. */
const FeedPostEditBox: React.FC<FeedPostEditBoxProps> = ({
  compact,
  value,
  onChange,
  mentionOptions,
  saving,
  onSave,
  onCancel,
}) => {
  const t = useTranslations('feed');
  const tp = useTranslations('feed_page');
  const canSave = value.trim().length > 0 && !saving;

  return (
    <AicserUi>
      <div className={`flex flex-col gap-2 ${compact ? 'px-3 py-2' : 'px-4 py-2.5'}`}>
        <MentionTextarea
          autoFocus
          value={value}
          onChange={onChange}
          options={mentionOptions}
          placeholder={tp('edit_post_placeholder')}
          minRows={2}
          maxRows={10}
          className="text-sm"
        />
        <div className="flex items-center justify-end gap-2">
          <Button size="sm" variant="outline" onClick={onCancel} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button size="sm" disabled={!canSave} onClick={onSave}>
            {saving ? <Spinner /> : null}
            {t('save')}
          </Button>
        </div>
      </div>
    </AicserUi>
  );
};

export default FeedPostEditBox;
