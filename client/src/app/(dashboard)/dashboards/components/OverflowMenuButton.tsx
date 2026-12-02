'use client';

import React, { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUi } from '@/components/aicser-ui/scope';

interface OverflowMenuButtonProps {
  /** Render prop so items that open a drawer/modal (e.g. Version History) can close this menu first. */
  children: (close: () => void) => React.ReactNode;
  ariaLabel: string;
  title?: string;
}

/**
 * Generic "..." overflow trigger for the studio toolbars. Controlled open state
 * (like `DashboardTabs.tsx`'s dashboard navigator) so interactive content — zoom
 * +/-, undo/redo — doesn't auto-close the menu on click; only outside-click,
 * Escape, or an explicit `close()` call does.
 */
export const OverflowMenuButton: React.FC<OverflowMenuButtonProps> = ({ children, ariaLabel, title }) => {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <AicserUi>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="icon-only-btn"
            aria-label={ariaLabel}
            title={title ?? ariaLabel}
          >
            <MoreHorizontal />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="flex w-auto min-w-[200px] flex-col gap-1">
          {children(close)}
        </PopoverContent>
      </Popover>
    </AicserUi>
  );
};

export default OverflowMenuButton;
