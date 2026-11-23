'use client';

import React from 'react';
import { Info } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

/** Quiet section label — consistent muted style + optional tooltip (no instructional paragraphs). */
export function PpLabel({
  children,
  tip,
}: {
  children: React.ReactNode;
  tip?: string;
}) {
  return (
    <AicserUi>
      <div className="pp-section-label">
        <span>{children}</span>
        {tip ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="pp-section-label-tip" aria-label={tip}>
                <Info className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{tip}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    </AicserUi>
  );
}

export default PpLabel;
