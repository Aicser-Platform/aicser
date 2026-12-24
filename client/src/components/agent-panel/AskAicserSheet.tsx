'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/aicser-ui/sheet';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { SurfaceAgentPanel, type SurfaceAgentPanelProps } from './SurfaceAgentPanel';
import { useUiText } from '@/lib/i18n/uiText';

export interface AskAicserExtraTab {
  id: string;
  label: string;
  content: React.ReactNode;
}

/**
 * Unified "Ask Aicser" sheet across surfaces (Notebooks, Sheets, Prepare, Semantic Layer):
 * one button, one ⌘J entry point, and optional surface helper tabs (e.g. Formula in Sheets).
 * Enterprise only.
 */
export function AskAicserSheet({
  shortcut = true,
  label = 'Ask Aicser',
  open: controlledOpen,
  onOpenChange,
  extraTab,
  activeTab: controlledTab,
  onActiveTabChange,
  ...props
}: Omit<SurfaceAgentPanelProps, 'onClose'> & {
  /** ⌘J opens it (off where ⌘J already asks about a cell). */
  shortcut?: boolean;
  label?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  extraTab?: AskAicserExtraTab;
  activeTab?: string;
  onActiveTabChange?: (tab: string) => void;
}) {
  const uiText = useUiText();
  const [internalOpen, setInternalOpen] = useState(false);
  const [internalTab, setInternalTab] = useState('ask');
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const currentTab = controlledTab ?? internalTab;
  const setTab = (next: string) => {
    if (controlledTab === undefined) setInternalTab(next);
    onActiveTabChange?.(next);
  };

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, shortcut]);
  if (!enabled) return null;

  const showExtra = Boolean(extraTab && currentTab === extraTab.id);

  return (
    <>
      <Button size="sm" variant={open ? 'secondary' : 'outline'} title={uiText("Ask Aicser (⌘J)")} onClick={() => setOpen(true)}>
        <AicserAvatar size={16} /> {label}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" showCloseButton={false} className="flex w-[min(28rem,100vw)] flex-col gap-0 p-0 sm:max-w-md">
          <SheetTitle className="sr-only">{label}</SheetTitle>
          {extraTab ? (
            <div className="flex items-center justify-between border-b px-3 py-2">
              <Segmented
                size="sm"
                label={uiText("Assistant mode")}
                value={showExtra ? extraTab.id : 'ask'}
                onChange={setTab}
                options={[
                  { label: 'Agent', value: 'ask' },
                  { label: extraTab.label, value: extraTab.id },
                ]}
              />
            </div>
          ) : null}
          {showExtra && extraTab ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-3">{extraTab.content}</div>
          ) : (
            <div className="min-h-0 flex-1">
              <SurfaceAgentPanel {...props} onClose={() => setOpen(false)} />
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
