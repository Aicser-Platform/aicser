'use client';

import React from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/aicser-ui/input';
import { cn } from '@/lib/ui/utils';

export interface FilterPill<T extends string = string> {
  key: T;
  label: string;
  count?: number;
}

/** Drive-style one-row filter toolbar: instant search (Esc clears) + filter pills + optional trailing controls. */
export function WorkspaceToolbar<T extends string = string>({
  search,
  onSearchChange,
  searchPlaceholder,
  pills,
  activePill,
  onPillChange,
  pillsLabel,
  trailing,
  className,
}: Readonly<{
  search: string;
  onSearchChange: (next: string) => void;
  searchPlaceholder: string;
  pills?: ReadonlyArray<FilterPill<T>>;
  activePill?: T;
  onPillChange?: (next: T) => void;
  pillsLabel?: string;
  trailing?: React.ReactNode;
  className?: string;
}>) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <div className="relative min-w-52 flex-1 sm:max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          aria-label={searchPlaceholder}
          placeholder={searchPlaceholder}
          className="pl-8"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && search) {
              e.stopPropagation();
              onSearchChange('');
            }
          }}
        />
      </div>
      {pills && pills.length > 1 && onPillChange ? (
        <div role="group" aria-label={pillsLabel || 'Filter'} className="flex flex-wrap items-center gap-1">
          {pills.map((pill) => {
            const active = activePill === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                aria-pressed={active}
                className={cn(
                  'h-7 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors',
                  active ? 'border-primary bg-primary/10 text-foreground' : 'bg-background text-muted-foreground hover:bg-muted',
                )}
                onClick={() => onPillChange(pill.key)}
              >
                {pill.label}
                {typeof pill.count === 'number' ? <span className="ml-1 opacity-70">{pill.count}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {trailing ? <div className="ml-auto flex items-center gap-2">{trailing}</div> : null}
    </div>
  );
}
