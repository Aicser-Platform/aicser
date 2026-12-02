'use client';

import React from 'react';
import { Calendar, Hash, Search, SquareCheck, Type } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import type { DashboardFilter } from '@/types/dashboard';

type PresetDef = {
  key: string;
  icon: React.ReactNode;
  labelKey: string;
  build: () => Partial<DashboardFilter>;
};

type Props = {
  onSelect: (filter: Partial<DashboardFilter>) => void;
  onAdvanced?: () => void;
};

export function FilterPresetPicker({ onSelect, onAdvanced }: Props) {
  const t = useTranslations('dashboards_page');

  const presets: PresetDef[] = [
    {
      key: 'date_range',
      icon: <Calendar className="size-4" />,
      labelKey: 'filter_preset_date_range',
      build: () => ({
        type: 'dateRange',
        name: t('filter_preset_date_range'),
        field: '',
        displayWidth: 'lg',
      }),
    },
    {
      key: 'single_date',
      icon: <Calendar className="size-4" />,
      labelKey: 'filter_preset_single_date',
      build: () => ({ type: 'date', name: t('filter_preset_single_date'), field: '' }),
    },
    {
      key: 'category',
      icon: <Type className="size-4" />,
      labelKey: 'filter_preset_category',
      build: () => ({ type: 'dropdown', name: t('filter_preset_category'), field: '' }),
    },
    {
      key: 'multi',
      icon: <SquareCheck className="size-4" />,
      labelKey: 'filter_preset_multi',
      build: () => ({ type: 'checkbox', name: t('filter_preset_multi'), field: '' }),
    },
    {
      key: 'numeric',
      icon: <Hash className="size-4" />,
      labelKey: 'filter_preset_numeric',
      build: () => ({ type: 'slider', name: t('filter_preset_numeric'), field: '', numericMin: 0, numericMax: 100 }),
    },
    {
      key: 'search',
      icon: <Search className="size-4" />,
      labelKey: 'filter_preset_search',
      build: () => ({ type: 'search', name: t('filter_preset_search'), field: '', displayWidth: 'md' }),
    },
  ];

  return (
    <AicserUi>
      <div>
        <p className="text-xs text-text-secondary mb-3">{t('filter_preset_hint')}</p>
        <div className="grid grid-cols-2 gap-2">
          {presets.map((p) => (
            <button
              key={p.key}
              type="button"
              className="flex flex-col items-start gap-1.5 px-3 py-2.5 rounded-md border border-border-light bg-bg-container text-xs font-medium text-left transition-colors hover:border-brand hover:bg-brand-subtle"
              onClick={() => onSelect(p.build())}
            >
              <span className="text-base text-brand">{p.icon}</span>
              <span>{t(p.labelKey as 'filter_preset_date_range')}</span>
            </button>
          ))}
        </div>
        {onAdvanced ? (
          <Button variant="link" className="mt-3 w-full" onClick={onAdvanced}>
            {t('add_drawer_manage_filters')}
          </Button>
        ) : null}
      </div>
    </AicserUi>
  );
}

export default FilterPresetPicker;
