'use client';

import React from 'react';
import { Eye, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { cn } from '@/lib/ui/utils';

/** Contextual multi-select batch bar: stays invisible until items are selected. */
export function SelectionActionBar({
  count,
  label,
  onAskAi,
  askAiLabel = 'Ask AI about selected',
  onQuickLook,
  quickLookLabel = 'Quick Look',
  onClear,
  clearLabel = 'Clear',
  extraActions,
  className,
}: Readonly<{
  count: number;
  label?: string;
  onAskAi?: () => void;
  askAiLabel?: string;
  onQuickLook?: () => void;
  quickLookLabel?: string;
  onClear: () => void;
  clearLabel?: string;
  extraActions?: React.ReactNode;
  className?: string;
}>) {
  if (count <= 0) return null;
  return (
    <div
      role="region"
      aria-label="Selection actions"
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm',
        className,
      )}
    >
      <span className="font-medium">{label ?? `${count} selected`}</span>
      <div className="flex flex-wrap items-center gap-2">
        {onAskAi ? (
          <Button size="sm" onClick={onAskAi}>
            <Sparkles className="size-3.5" />
            {askAiLabel}
          </Button>
        ) : null}
        {onQuickLook && count === 1 ? (
          <Button size="sm" variant="outline" onClick={onQuickLook}>
            <Eye className="size-3.5" />
            {quickLookLabel}
          </Button>
        ) : null}
        {extraActions}
        <Button size="sm" variant="ghost" onClick={onClear}>
          <X className="size-3.5" />
          {clearLabel}
        </Button>
      </div>
    </div>
  );
}
