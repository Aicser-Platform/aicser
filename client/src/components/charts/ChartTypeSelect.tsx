'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { chartTypeSelectOptions } from './chartTypeCatalog';

export interface ChartTypeSelectProps {
  value: string;
  availableTypes: readonly string[];
  onChange: (chartType: string) => void;
  size?: 'small' | 'middle' | 'large';
  disabled?: boolean;
  className?: string;
}

/** Icon-only style chart type dropdown (no "Chart type" label). */
export const ChartTypeSelect: React.FC<ChartTypeSelectProps> = ({
  value,
  availableTypes,
  onChange,
  size = 'small',
  disabled,
  className,
}) => {
  const t = useTranslations('chat_page');
  const options = chartTypeSelectOptions(availableTypes);

  return (
    <AicserUiInline>
      <NativeSelect
        className={className ?? 'chart-type-select'}
        size={size === 'small' ? 'sm' : 'default'}
        value={value}
        disabled={disabled || options.length <= 1}
        onChange={(e) => onChange(e.target.value)}
        aria-label={t('chart_type')}
      >
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>
        ))}
      </NativeSelect>
    </AicserUiInline>
  );
};
