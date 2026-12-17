'use client';

import React from 'react';
import { Ban } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { UiText } from '@/lib/i18n/uiText';

interface DisabledVisualPlaceholderProps {
  chartType: string;
  label?: string;
  minHeight?: number;
}

export const DisabledVisualPlaceholder: React.FC<DisabledVisualPlaceholderProps> = ({
  chartType,
  label,
  minHeight = 200,
}) => {
  const displayLabel = label || chartType.charAt(0).toUpperCase() + chartType.slice(1);

  return (
    <AicserUi>
      <div
        data-testid="disabled-visual-placeholder"
        className="flex h-full w-full flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/40 px-6 py-8 text-center"
        style={{ minHeight }}
      >
        <Ban className="mb-2.5 size-6 text-muted-foreground" />
        <div className="text-sm font-semibold text-foreground">
          {displayLabel} visual is not active
        </div>
        <div className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
          <UiText s="This chart is currently disabled or not included in your organization's subscription. Contact an administrator to enable it in" /> <strong>Settings &gt; Plug-ins</strong>. Your saved
          chart configuration and data remain intact.
        </div>
      </div>
    </AicserUi>
  );
};
