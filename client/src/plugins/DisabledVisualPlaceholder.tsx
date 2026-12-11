'use client';

import React from 'react';
import { StopOutlined } from '@ant-design/icons';
import { useTranslations } from 'next-intl';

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
  const t = useTranslations('plugins');
  const displayLabel = label || chartType.charAt(0).toUpperCase() + chartType.slice(1);

  return (
    <div
      role="status"
      data-testid="disabled-visual-placeholder"
      className="flex h-full w-full flex-col items-center justify-center rounded-lg border border-dashed border-[var(--ant-color-border)] bg-[var(--ant-color-fill-quaternary)] px-6 py-8 text-center"
      style={{ minHeight }}
    >
      <StopOutlined className="mb-2.5 text-2xl text-[var(--ant-color-text-tertiary)]" />
      <div className="text-sm font-semibold text-[var(--ant-color-text)]">
        {t('disabled_title', { label: displayLabel })}
      </div>
      <div className="mt-1 max-w-md text-xs leading-relaxed text-[var(--ant-color-text-tertiary)]">
        {t.rich('disabled_description', {
          strong: (chunks) => <strong>{chunks}</strong>,
        })}
      </div>
    </div>
  );
};

