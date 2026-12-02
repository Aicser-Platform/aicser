'use client';

import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/ui/utils';

export type StepItem = {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
};

/**
 * A horizontal progress of steps (replaces AntD Steps): done steps show a check, the current one is filled, lines join
 * them. With `onChange`, steps are buttons (jump to a step, e.g. while editing).
 */
function Steps({
  items,
  current,
  onChange,
  className,
}: {
  items: StepItem[];
  current: number;
  onChange?: (index: number) => void;
  className?: string;
}) {
  return (
    <ol className={cn('m-0 flex list-none flex-wrap items-center gap-x-2 gap-y-2 p-0', className)}>
      {items.map((item, index) => {
        const state = index < current ? 'done' : index === current ? 'current' : 'todo';
        const marker = (
          <span
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-medium [&_svg]:size-3.5',
              state === 'done' && 'border-primary bg-primary/15 text-primary-hover dark:text-primary',
              state === 'current' && 'border-primary bg-primary text-primary-foreground',
              state === 'todo' && 'border-input text-muted-foreground'
            )}
            aria-hidden
          >
            {state === 'done' ? <Check /> : (item.icon ?? index + 1)}
          </span>
        );
        const text = (
          <span className="flex flex-col text-left">
            <span className={cn('text-sm font-medium leading-tight', state === 'todo' && 'text-muted-foreground')}>{item.title}</span>
            {item.description ? <span className="text-xs text-muted-foreground">{item.description}</span> : null}
          </span>
        );
        const clickable = Boolean(onChange) && !item.disabled && index !== current;
        return (
          <li key={index} className="flex items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
            {clickable ? (
              <button
                type="button"
                onClick={() => onChange?.(index)}
                className="flex items-center gap-2 rounded-md border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {marker}
                {text}
              </button>
            ) : (
              <span className={cn('flex items-center gap-2', item.disabled && 'opacity-60')}>
                {marker}
                {text}
              </span>
            )}
            {index < items.length - 1 ? (
              <span className={cn('h-px w-4 shrink-0', index < current ? 'bg-primary' : 'bg-border')} aria-hidden />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

export { Steps };
