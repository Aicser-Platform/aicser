import * as React from 'react';
import 'flag-icons/css/flag-icons.min.css';
import { cn } from '@/lib/ui/utils';

/** A country's flag (flag-icons SVG, 4:3) from its ISO 3166 code, e.g. KH. Decorative: say the country in text. */
function Flag({ code, className }: { code: string; className?: string }) {
  return (
    <span aria-hidden className={cn('fi shrink-0 rounded-[2px] shadow-[0_0_0_1px_rgb(0_0_0/0.08)]', `fi-${code.toLowerCase()}`, className)} />
  );
}

export { Flag };
