'use client';

import React from 'react';
import { Copy, Info } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export interface ErrorDetailsButtonProps {
  /** Raw/technical error text — shown copyable inside the popover. */
  technicalDetail: string;
  /** Button label, e.g. "Show details". */
  label: string;
  /** Popover heading, e.g. "Error details". */
  title?: string;
  size?: 'small' | 'middle';
}

/**
 * Small "Show details" affordance that opens the raw/technical error text in
 * an accessible, copyable popover — replaces dumping technical error strings
 * into a native `title` tooltip (not keyboard-reachable, not copyable).
 */
export const ErrorDetailsButton: React.FC<ErrorDetailsButtonProps> = ({
  technicalDetail,
  label,
  title,
  size = 'small',
}) => {
  const uiText = useUiText();
  if (!technicalDetail || !technicalDetail.trim()) return null;

  return (
    <AicserUiInline>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            size={size === 'small' ? 'sm' : 'default'}
            variant="link"
            onClick={(e) => e.stopPropagation()}
          >
            <Info />
            {label}
          </Button>
        </PopoverTrigger>
        <PopoverContent side="bottom" className="w-[min(420px,calc(100vw-2rem))]">
          {title ? <p className="m-0 font-medium">{title}</p> : null}
          <pre className="m-0 max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{technicalDetail}</pre>
          <Button
            size="sm"
            variant="outline"
            onClick={() => { void navigator.clipboard?.writeText(technicalDetail); }}
            aria-label={uiText("Copy")}
          >
            <Copy />
            <UiText s="Copy" />
          </Button>
        </PopoverContent>
      </Popover>
    </AicserUiInline>
  );
};

export default ErrorDetailsButton;
