'use client';

import React from 'react';
import { Info } from 'lucide-react';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

/** Explanation on demand: an ⓘ beside a label instead of a sentence on the page. */
export function InfoHint({ text }: { text: React.ReactNode }) {
  return (
    <AicserUiInline>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label={typeof text === 'string' ? text : 'More information'}
            className="ms-1.5 inline-flex cursor-help items-center border-0 bg-transparent p-0 align-middle text-muted-foreground hover:text-foreground">
            <Info className="size-3.5" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
      </Tooltip>
    </AicserUiInline>
  );
}
