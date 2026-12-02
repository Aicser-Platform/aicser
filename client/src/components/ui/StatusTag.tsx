'use client';

import React from 'react';
import { CircleAlert, CircleCheck, CircleMinus, Clock, Info, TriangleAlert } from 'lucide-react';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { cn } from '@/lib/ui/utils';

export type StatusTone = 'ok' | 'error' | 'warning' | 'info' | 'pending' | 'neutral';

const TONE: Record<StatusTone, { cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
  ok: { cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300', Icon: CircleCheck },
  error: { cls: 'bg-destructive/10 text-destructive', Icon: CircleAlert },
  warning: { cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300', Icon: TriangleAlert },
  info: { cls: 'bg-primary/15 text-primary-hover dark:text-primary', Icon: Info },
  pending: { cls: 'bg-muted text-muted-foreground', Icon: Clock },
  neutral: { cls: 'bg-muted text-muted-foreground', Icon: CircleMinus },
};

/**
 * A state shown the same way everywhere: tone colour plus a shape, so it still reads for people
 * who can't tell red from green, sized to its text (never stretched to the column).
 */
export function StatusTag({ tone, children, className }: { tone: StatusTone; children: React.ReactNode; className?: string }) {
  const { cls, Icon } = TONE[tone];
  return (
    <AicserUiInline>
      <span className={cn('status-tag inline-flex w-fit items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap', cls, className)}>
        <Icon className="size-3" aria-hidden />
        {children}
      </span>
    </AicserUiInline>
  );
}

/** A stored status word ('past_due', 'active') as a label ('Past due', 'Active'), never shouted. */
export function humanizeStatus(status?: string | null): string {
  const words = String(status ?? '').replace(/_/g, ' ').trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '—';
}
