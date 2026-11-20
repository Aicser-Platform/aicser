'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import { useEffect, useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/aicser-ui/sheet';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { SurfaceAgentPanel, type SurfaceAgentPanelProps } from './SurfaceAgentPanel';

/**
 * "Ask Aicser" for pages without a side column (Prepare, the semantic layer): a button that opens
 * the same panel as the editors in a side sheet. ⌘J opens it too. Enterprise only.
 */
export function AskAicserSheet({
  shortcut = true,
  label = 'Ask Aicser',
  ...props
}: Omit<SurfaceAgentPanelProps, 'onClose'> & {
  /** ⌘J opens it (off where ⌘J already asks about a cell). */
  shortcut?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const enabled = isEnterpriseEdition();
  useEffect(() => {
    if (!enabled || !shortcut) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, shortcut]);
  if (!enabled) return null;
  return (
    <>
      <Button size="sm" variant={open ? 'secondary' : 'outline'} title="Ask Aicser (⌘J)" onClick={() => setOpen(true)}>
        <AicserAvatar size={16} /> {label}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" showCloseButton={false} className="w-[min(28rem,100vw)] gap-0 p-0 sm:max-w-md">
          <SheetTitle className="sr-only">Ask Aicser</SheetTitle>
          <SurfaceAgentPanel {...props} onClose={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </>
  );
}
