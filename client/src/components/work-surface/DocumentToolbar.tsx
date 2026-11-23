'use client';

import React from 'react';
import { CloudSync } from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import './work-surface.css';

export type DocumentSaveTone = 'ok' | 'warn' | 'danger';

export type DocumentToolbarProps = {
  title: string;
  titlePlaceholder?: string;
  titleReadOnly?: boolean;
  titleAriaLabel: string;
  onTitleChange?: (value: string) => void;
  onTitleBlur?: () => void;
  saveLabel?: React.ReactNode;
  saveTone?: DocumentSaveTone;
  saveTooltip?: React.ReactNode;
  viewOnly?: boolean;
  viewOnlyLabel?: string;
  statusTags?: React.ReactNode;
  menuRow?: React.ReactNode;
  actions?: React.ReactNode;
};

/**
 * Shared document chrome for Sheets and Notebooks — one product voice above the editor surface.
 */
export function DocumentToolbar({
  title,
  titlePlaceholder,
  titleReadOnly,
  titleAriaLabel,
  onTitleChange,
  onTitleBlur,
  saveLabel,
  saveTone = 'ok',
  saveTooltip,
  viewOnly,
  viewOnlyLabel,
  statusTags,
  menuRow,
  actions,
}: DocumentToolbarProps) {
  const saveClass = saveTone === 'danger' ? 'text-destructive' : saveTone === 'warn' ? 'text-amber-600' : 'text-muted-foreground';

  const toolbarActions = menuRow || actions ? (
    <div className="ws-doc__actions flex flex-wrap items-center gap-2">
      {menuRow}
      {actions}
    </div>
  ) : null;

  const save = (
    <span className={`ws-doc__save inline-flex items-center gap-1 ${saveClass}`} aria-live="polite">
      <CloudSync className="size-3.5" /> {saveLabel}
    </span>
  );

  return (
    <AicserUi>
      <header className="ws-doc">
        <div className="ws-doc__row">
          <div className="ws-doc__title">
            <Input
              className="ws-doc__title-input border-0 bg-transparent shadow-none focus-visible:ring-0"
              value={title}
              readOnly={titleReadOnly}
              placeholder={titlePlaceholder}
              maxLength={200}
              aria-label={titleAriaLabel}
              onChange={(e) => onTitleChange?.(e.target.value)}
              onBlur={onTitleBlur}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
              }}
            />
            {viewOnly ? (
              <Badge variant="secondary">{viewOnlyLabel}</Badge>
            ) : saveLabel ? (
              saveTooltip ? (
                <Tooltip>
                  <TooltipTrigger asChild>{save}</TooltipTrigger>
                  <TooltipContent>{saveTooltip}</TooltipContent>
                </Tooltip>
              ) : save
            ) : null}
            {statusTags}
          </div>
          {toolbarActions}
        </div>
      </header>
    </AicserUi>
  );
}
