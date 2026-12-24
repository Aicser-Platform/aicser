'use client';

import React from 'react';
import { ArrowLeft, CloudSync } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { FILE_TYPES, type FileType } from '@/lib/office/fileTypes';
import { cn } from '@/lib/ui/utils';
import { Badge } from '@/components/aicser-ui/badge';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { FileSwitcher } from '@/components/office/FileSwitcher';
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
  /** Back to the list, with its name (as Docs and Slides have). */
  onBack?: () => void;
  backLabel?: string;
  /** The file's kind, for its icon beside the title. */
  fileType?: FileType;
  /** The open file: its icon then switches to another file of the same kind. */
  fileId?: string;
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
  onBack,
  backLabel,
  fileType,
  fileId,
}: DocumentToolbarProps) {
  const kind = fileType ? FILE_TYPES[fileType] : null;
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
            {onBack ? (
              <Button variant="ghost" size="icon-sm" aria-label={backLabel} title={backLabel} onClick={onBack}><ArrowLeft /></Button>
            ) : null}
            {fileType && fileId ? <FileSwitcher fileType={fileType} currentId={fileId} />
              : kind ? <kind.icon className={cn('size-5 shrink-0', kind.text)} aria-hidden="true" /> : null}
            <Input
              className="ws-doc__title-input h-8 max-w-md border-transparent bg-transparent px-1 text-base font-semibold shadow-none hover:border-input focus-visible:border-input focus-visible:ring-0 dark:bg-transparent"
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
