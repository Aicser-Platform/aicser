'use client';

import * as React from 'react';
import { ChevronsUpDown, Search } from 'lucide-react';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { cn } from '@/lib/ui/utils';

export type MultiSelectOption = { value: string; label: string };

/** Pick several from a list: a button that says what is picked, a popover with a search box and checkboxes. */
export function MultiSelect({
  value,
  onChange,
  options,
  placeholder,
  summary,
  searchPlaceholder,
  emptyText,
  className,
  disabled,
  id,
  'aria-label': ariaLabel,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  options: MultiSelectOption[];
  /** Shown when nothing is picked (usually what that means: "All charts"). */
  placeholder: string;
  /** Shown when more than one is picked. */
  summary: (count: number) => string;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
}) {
  const [query, setQuery] = React.useState('');
  const base = React.useId();
  const words = query.trim().toLowerCase();
  const shown = words ? options.filter((o) => o.label.toLowerCase().includes(words)) : options;
  const picked = options.filter((o) => value.includes(o.value));
  const text = picked.length === 0 ? placeholder : picked.length === 1 ? picked[0].label : summary(picked.length);

  return (
    <Popover onOpenChange={(open) => open && setQuery('')}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          aria-label={ariaLabel ? `${ariaLabel}: ${text}` : undefined}
          className={cn(
            'flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30',
            className,
          )}
        >
          <span className={cn('truncate', picked.length === 0 && 'text-muted-foreground')}>{text}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="gap-0 p-0">
        {options.length > 7 ? (
          <div className="flex items-center gap-2 border-b px-2.5">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <input
              className="h-9 w-full border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
            />
          </div>
        ) : null}
        <ul className="m-0 max-h-64 list-none overflow-y-auto p-1" role="group" aria-label={ariaLabel}>
          {shown.map((o) => (
            <li key={o.value}>
              <label
                htmlFor={`${base}-${o.value}`}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
              >
                <Checkbox
                  id={`${base}-${o.value}`}
                  checked={value.includes(o.value)}
                  onCheckedChange={(on) => onChange(on === true ? [...value, o.value] : value.filter((v) => v !== o.value))}
                />
                <span className="min-w-0 truncate" title={o.label}>{o.label}</span>
              </label>
            </li>
          ))}
          {shown.length === 0 ? <li className="px-2 py-1.5 text-sm text-muted-foreground">{emptyText}</li> : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
