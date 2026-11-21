'use client';

import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/ui/utils';

/** Work in progress inside a control or a small area (pages use PageLoading / skeletons instead). */
function Spinner({ className, label }: { className?: string; label?: string }) {
  return <Loader2 role="status" aria-label={label ?? 'Loading'} className={cn('size-4 animate-spin text-muted-foreground', className)} />;
}

export { Spinner };
