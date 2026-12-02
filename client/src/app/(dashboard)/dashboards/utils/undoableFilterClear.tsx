'use client';

import React from 'react';
import { Button } from '@/components/aicser-ui/button';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { notify as message } from '@/lib/ui/notify';

/**
 * Clear the dashboard's filter selections with an Undo (Gmail / Notion pattern) instead of a
 * confirmation dialog: the action is cheap and reversible, and never touches widgets or the
 * filters themselves — only what's currently selected in them.
 */
export function clearFiltersWithUndo<T>(
  previous: T[],
  apply: (next: T[]) => void,
  labels: { cleared: string; undo: string },
): void {
  if (!previous.length) return;
  const snapshot = [...previous];
  apply([]);
  const key = 'dashboard-filters-cleared';
  message.open({
    key,
    type: 'info',
    duration: 6,
    content: (
      <AicserUiInline>
        <span>
          {labels.cleared}{' '}
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              apply(snapshot);
              message.destroy(key);
            }}
          >
            {labels.undo}
          </Button>
        </span>
      </AicserUiInline>
    ),
  });
}
