'use client';

import React from 'react';
import { RotateCw } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { UiText } from '@/lib/i18n/uiText';

interface FeedPreviewEmptyProps {
  /** Primary message (already translated by the caller). */
  label: string;
  /** Optional secondary hint line. */
  hint?: string;
  /** Smaller footprint for grid cards — avoids a tall, conspicuously blank box. */
  compact?: boolean;
  /** When set, shows a Retry button — use only for an actual fetch failure, not a
   *  legitimate "nothing to preview" state where retrying wouldn't change anything. */
  onRetry?: () => void;
}

/**
 * Professional placeholder for feed card previews that have nothing to render.
 */
export const FeedPreviewEmpty: React.FC<FeedPreviewEmptyProps> = ({ label, hint, compact = false, onRetry }) => (
  <AicserUi>
    <div
      className={`flex h-full w-full items-center justify-center px-6 ${compact ? 'min-h-[100px] scale-90 py-3' : 'min-h-[180px] py-8'}`}
    >
      <Empty
        title={label}
        description={hint}
        action={
          onRetry ? (
            <Button size="sm" variant="outline" onClick={onRetry}>
              <RotateCw />
              <UiText s="Retry" />
            </Button>
          ) : undefined
        }
      />
    </div>
  </AicserUi>
);

export default FeedPreviewEmpty;
