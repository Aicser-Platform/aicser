'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUi } from '@/components/aicser-ui/scope';
import { PpLabel } from './PpLabel';
import { getColorsFromPalette } from '../widgets/WidgetRendererConfig';
import { resolveChartPaletteId } from '../utils/chartPaletteCatalog';
import { makeCategoryLabelFormatter } from '../utils/numberFormatter';

const MAX_ITEMS = 24;

type ChartDataLike = { x?: unknown[]; series?: Array<{ name?: string }> } | undefined;

function pickerHex(value: string): string {
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = [trimmed[1], trimmed[2], trimmed[3]];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#000000';
}

/**
 * Pick the colour of any one series, bar or slice (Datawrapper "customize colors"): each item
 * shows its current colour; clicking it changes just that item. The palette colours the rest.
 */
export function ItemColorsField({
  chartType,
  chartData,
  chartOptions,
  dashboardDefaultPalette,
  onChange,
}: {
  chartType: string;
  chartData: ChartDataLike;
  chartOptions: Record<string, any>;
  dashboardDefaultPalette?: string;
  onChange: (colorOverrides: Record<string, string> | undefined) => void;
}) {
  const t = useTranslations('chart_specific_fields');
  const series = (chartData?.series || []).map((s) => String(s?.name ?? '')).filter(Boolean);
  const perCategory =
    series.length <= 1 &&
    (['pie', 'donut', 'funnel', 'treemap'].includes(chartType) || (chartType === 'bar' && chartOptions?.varyColors === true));
  const raw: string[] = perCategory ? (chartData?.x || []).map((v) => String(v ?? '')) : series.length > 1 ? series : [];
  if (raw.length === 0) return null;

  const label = perCategory ? makeCategoryLabelFormatter(chartData?.x as unknown[]) : (v: unknown) => String(v);
  const paletteId = resolveChartPaletteId(chartOptions?.colorPalette, dashboardDefaultPalette);
  const palette = getColorsFromPalette(paletteId === 'custom' ? 'default' : paletteId, raw.length);
  const overrides: Record<string, string> = chartOptions?.colorOverrides || {};
  const shown = raw.slice(0, MAX_ITEMS);

  const set = (name: string, color: string | null) => {
    const next = { ...overrides };
    if (color) next[name] = color;
    else delete next[name];
    onChange(Object.keys(next).length ? next : undefined);
  };

  return (
    <AicserUi>
      <div className="pp-item-colors">
        <div className="pp-item-colors-head">
          <PpLabel tip={t('item_colors_tip')}>{t('item_colors')}</PpLabel>
          {Object.keys(overrides).length ? (
            <Button variant="link" size="sm" onClick={() => onChange(undefined)}>
              {t('item_colors_reset')}
            </Button>
          ) : null}
        </div>
        <ul className="pp-item-colors-list">
          {shown.map((name, i) => {
            const current = overrides[name] || palette[i % palette.length];
            return (
              <li key={name}>
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      aria-label={label(name)}
                      className="size-5 shrink-0 rounded border border-input"
                      style={{ background: current }}
                    />
                  </PopoverTrigger>
                  <PopoverContent className="w-auto">
                    <input
                      type="color"
                      aria-label={label(name)}
                      value={pickerHex(String(current))}
                      onChange={(e) => set(name, e.target.value)}
                      className="h-8 w-full cursor-pointer rounded-md border border-input bg-transparent p-0.5"
                    />
                    <div className="mt-2 grid grid-cols-8 gap-1" role="group" aria-label={t('item_colors_palette')}>
                      {palette.slice(0, 20).map((color) => (
                        <button
                          key={color}
                          type="button"
                          aria-label={color}
                          className="size-4 rounded border border-input"
                          style={{ background: color }}
                          onClick={() => set(name, color)}
                        />
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
                <span className="pp-item-colors-name" title={label(name)}>
                  {label(name)}
                </span>
                {overrides[name] ? (
                  <Button variant="ghost" size="sm" className="pp-item-colors-clear" onClick={() => set(name, null)}>
                    {t('item_colors_use_palette')}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {raw.length > MAX_ITEMS ? (
          <div className="pp-item-colors-more">{t('item_colors_more', { count: raw.length - MAX_ITEMS })}</div>
        ) : null}
      </div>
    </AicserUi>
  );
}
