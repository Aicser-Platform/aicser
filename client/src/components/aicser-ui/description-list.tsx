'use client';

import * as React from 'react';
import { cn } from '@/lib/ui/utils';

/** Label and value pairs (replaces AntD Descriptions). */
function DescriptionList({ items, columns = 1, className }: {
  items: { key?: string; label: React.ReactNode; value: React.ReactNode }[]; columns?: 1 | 2 | 3; className?: string;
}) {
  return (
    <dl className={cn('m-0 grid gap-x-6 gap-y-2 text-sm', columns === 2 && 'sm:grid-cols-2', columns === 3 && 'sm:grid-cols-3', className)}>
      {items.map((it, i) => (
        <div key={it.key ?? i} className="flex min-w-0 flex-col">
          <dt className="text-xs text-muted-foreground">{it.label}</dt>
          <dd className="m-0 min-w-0 break-words">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One number with its label (replaces AntD Statistic). */
function Stat({ label, value, hint, className }: { label: React.ReactNode; value: React.ReactNode; hint?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-0.5', className)}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

export { DescriptionList, Stat };
