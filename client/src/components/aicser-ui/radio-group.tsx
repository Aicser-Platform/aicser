'use client';

import * as React from 'react';
import { RadioGroup as R } from 'radix-ui';
import { cn } from '@/lib/ui/utils';

/** One choice from a few, all visible (replaces AntD Radio.Group). */
function RadioGroup({ className, ...props }: React.ComponentProps<typeof R.Root>) {
  return <R.Root data-slot="radio-group" className={cn('grid gap-2', className)} {...props} />;
}

function RadioGroupItem({ className, children, id, ...props }: React.ComponentProps<typeof R.Item> & { children?: React.ReactNode }) {
  const auto = React.useId();
  const itemId = id ?? auto;
  return (
    <label htmlFor={itemId} className="flex cursor-pointer items-center gap-2 text-sm">
      <R.Item id={itemId} className={cn('flex size-4 items-center justify-center rounded-full border border-input outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=checked]:border-primary', className)} {...props}>
        <R.Indicator className="size-2 rounded-full bg-primary" />
      </R.Item>
      {children}
    </label>
  );
}

export { RadioGroup, RadioGroupItem };
