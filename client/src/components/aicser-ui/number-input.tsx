'use client';

import * as React from 'react';
import { Input } from '@/components/aicser-ui/input';
import { cn } from '@/lib/ui/utils';

/** A number field (replaces AntD InputNumber): empty is null, optional text before/after (currency, unit). */
function NumberInput({ value, onChange, prefix, suffix, className, ...props }:
  Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'prefix'> & {
    value: number | null | undefined; onChange: (v: number | null) => void; prefix?: React.ReactNode; suffix?: React.ReactNode;
  }) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      {prefix ? <span className="text-sm text-muted-foreground">{prefix}</span> : null}
      <Input type="number" inputMode="decimal" value={value ?? ''} {...props}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
      {suffix ? <span className="text-sm whitespace-nowrap text-muted-foreground">{suffix}</span> : null}
    </div>
  );
}

export { NumberInput };
