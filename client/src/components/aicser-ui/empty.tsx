'use client';

import * as React from 'react';
import { Inbox } from 'lucide-react';
import { cn } from '@/lib/ui/utils';

/** Nothing here yet: an icon, one line on why, and the one thing to do about it (replaces AntD Empty/Result). */
function Empty({ icon, title, description, action, className, iconClassName }: {
  icon?: React.ReactNode; title?: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode; className?: string; iconClassName?: string;
}) {
  return (
    <div data-slot="empty" className={cn('flex flex-col items-center justify-center gap-2 px-4 py-10 text-center', className)}>
      <span className={cn('flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground', !iconClassName && '[&_svg]:size-5', iconClassName)}>{icon ?? <Inbox />}</span>
      {title ? <p className="m-0 text-sm font-medium">{title}</p> : null}
      {description ? <p className="m-0 max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export { Empty };
