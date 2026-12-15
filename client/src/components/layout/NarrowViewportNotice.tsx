'use client';

/**
 * Dismissible banner shown below a given viewport width — for desktop-first
 * canvas surfaces (SQL editor, chart designer) that have no responsive layout
 * yet, so narrow-viewport users at least get a signal instead of a silently
 * broken layout. Dismissal is remembered per-surface in localStorage.
 */

import React, { useEffect, useState } from 'react';
import { Monitor, X } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { useUiText } from '@/lib/i18n/uiText';

const STORAGE_PREFIX = 'aicser:narrow-viewport-notice-dismissed:';

export interface NarrowViewportNoticeProps {
  message: string;
  /** Unique per surface (e.g. "query-editor", "chart-designer") — used as the localStorage key. */
  storageKey: string;
  breakpoint?: number;
}

export const NarrowViewportNotice: React.FC<NarrowViewportNoticeProps> = ({
  message,
  storageKey,
  breakpoint = 768,
}) => {
  const uiText = useUiText();
  const [isNarrow, setIsNarrow] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(`${STORAGE_PREFIX}${storageKey}`) === '1');
    } catch {
      setDismissed(false);
    }

    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`);
    const update = () => setIsNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [storageKey, breakpoint]);

  if (!isNarrow || dismissed) return null;

  return (
    <AicserUi>
      <div className="px-3 py-1.5">
        <div role="status" className="flex items-center gap-2 rounded-lg bg-amber-500/15 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
          <Monitor className="size-4 shrink-0" aria-hidden />
          <span className="flex-1">{message}</span>
          <button type="button" aria-label={uiText("Dismiss")} className="inline-flex border-0 bg-transparent p-1 text-current"
            onClick={() => {
              setDismissed(true);
              try {
                window.localStorage.setItem(`${STORAGE_PREFIX}${storageKey}`, '1');
              } catch {
                // private browsing / storage disabled — dismissal just won't persist
              }
            }}>
            <X className="size-4" aria-hidden />
          </button>
        </div>
      </div>
    </AicserUi>
  );
};

export default NarrowViewportNotice;
