'use client';

import React from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { PpLabel } from './PpLabel';
import { AdvancedCollapse } from './AdvancedCollapse';
import { TEXT_FONTS } from '../widgets/textStyles';
import { getWidgetPropertyProfile } from './widgetPropertyProfile';

type Row = {
  key: string;
  label: string;
  colorKey: string;
  sizeKey: string;
  boldKey?: string;
  /** Default size shown as the placeholder (px). */
  size: number;
};

function pickerHex(value?: string | null): string {
  const trimmed = String(value ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = [trimmed[1], trimmed[2], trimmed[3]];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#000000';
}

function OptionalColor({
  label,
  value,
  onChange,
}: {
  label: string;
  value?: string | null;
  onChange: (next: string | undefined) => void;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="color"
        aria-label={label}
        value={pickerHex(value)}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-8 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
      />
      {value ? (
        <Button type="button" variant="ghost" size="icon-xs" aria-label={label} onClick={() => onChange(undefined)}>
          <X />
        </Button>
      ) : null}
    </span>
  );
}

/**
 * Format → Text: one font, size and color for all of the chart's text (the quick path), and
 * per-element color / size / bold for title, axis labels, data labels and legend, folded.
 */
export function ChartTextFields({
  chartType,
  chartOptions,
  isDesigner,
  onUpdateChartOptions,
}: {
  chartType: string;
  chartOptions: Record<string, any>;
  isDesigner?: boolean;
  onUpdateChartOptions: (updates: Record<string, any>) => void;
}) {
  const t = useTranslations('chart_options');
  const profile = getWidgetPropertyProfile(chartType);
  if (profile.kind === 'content' || profile.kind === 'control') return null;

  const set = (key: string, value: unknown) => onUpdateChartOptions({ [key]: value === '' || value === null ? undefined : value });
  const rows: Row[] = [
    // The Designer shows the title in its toolbar, not on a card.
    ...(!isDesigner
      ? [{ key: 'title', label: t('text_title'), colorKey: 'titleColor', sizeKey: 'titleSize', boldKey: 'titleBold', size: 14 }]
      : []),
    ...(profile.showCartesianAxes
      ? [{ key: 'axis', label: t('text_axis'), colorKey: 'axisTextColor', sizeKey: 'axisTextSize', size: 11 }]
      : []),
    ...(profile.showDataLabelToggle
      ? [{ key: 'labels', label: t('text_data_labels'), colorKey: 'dataLabelColor', sizeKey: 'dataLabelSize', boldKey: 'dataLabelBold', size: 11 }]
      : []),
    ...(profile.showLegendToggle
      ? [{ key: 'legend', label: t('text_legend'), colorKey: 'legendTextColor', sizeKey: 'legendTextSize', size: 12 }]
      : []),
  ];
  const perElementUsed = rows.some(
    (r) => chartOptions[r.colorKey] || chartOptions[r.sizeKey] || (r.boldKey && chartOptions[r.boldKey] !== undefined),
  );
  const textSize = (chartOptions.textSize || 'medium') as 'small' | 'medium' | 'large';

  return (
    <AicserUi>
      <div className="pp-format-section">
        <PpLabel>{t('text')}</PpLabel>
        <div className="pp-format-stack">
          <div className="pp-text-row">
            <NativeSelect
              size="sm"
              className="min-w-0 flex-1"
              aria-label={t('text_font')}
              value={chartOptions.textFont || 'default'}
              style={{ fontFamily: TEXT_FONTS[chartOptions.textFont || 'default'] || undefined }}
              onChange={(e) => set('textFont', e.target.value === 'default' ? undefined : e.target.value)}
            >
              {Object.entries(TEXT_FONTS).map(([id, family]) => (
                <NativeSelectOption key={id} value={id} style={{ fontFamily: family || undefined }}>
                  {t(`text_font_${id}`)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <OptionalColor label={t('text')} value={chartOptions.textColor} onChange={(v) => set('textColor', v)} />
          </div>
          <Segmented
            label={t('text')}
            size="sm"
            className="w-full"
            value={textSize}
            options={[
              { label: t('text_size_small'), value: 'small' },
              { label: t('text_size_medium'), value: 'medium' },
              { label: t('text_size_large'), value: 'large' },
            ]}
            onChange={(v) => set('textSize', v === 'medium' ? undefined : v)}
          />
          {rows.length ? (
            <AdvancedCollapse title={t('text_per_element')} active={perElementUsed}>
              <div className="pp-text-elements">
                {rows.map((r) => (
                  <div key={r.key} className="pp-text-element">
                    <span className="pp-text-element-name">{r.label}</span>
                    <OptionalColor
                      label={r.label}
                      value={chartOptions[r.colorKey]}
                      onChange={(v) => set(r.colorKey, v)}
                    />
                    <NumberInput
                      className="w-24"
                      min={8}
                      max={40}
                      placeholder={String(r.size)}
                      value={typeof chartOptions[r.sizeKey] === 'number' ? chartOptions[r.sizeKey] : null}
                      aria-label={`${r.label} ${t('text_size')}`}
                      onChange={(v) => set(r.sizeKey, v === null ? undefined : Number(v))}
                    />
                    {r.boldKey ? (
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={r.key === 'title' ? chartOptions.titleBold !== false : chartOptions[r.boldKey] === true}
                          onCheckedChange={(checked) =>
                            set(r.boldKey!, r.key === 'title' ? (checked === true ? undefined : false) : checked === true || undefined)
                          }
                        />
                        {t('text_bold')}
                      </label>
                    ) : (
                      <span />
                    )}
                  </div>
                ))}
              </div>
            </AdvancedCollapse>
          ) : null}
        </div>
      </div>
    </AicserUi>
  );
}
