'use client';

import React, { useMemo } from 'react';
import { ChevronDown, Palette, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { AicserUi } from '@/components/aicser-ui/scope';
import { LAYOUT_PRESETS, type LayoutPreset } from './LayoutPresetsMenu';
import { suggestLayoutPreset } from '../utils/layoutScaffolds';
import type { WidgetInstance } from '../stores/dashboardStoreTypes';
import {
  CHART_PALETTE_CATALOG,
  DEFAULT_CHART_PALETTE_ID,
  type ChartPaletteId,
} from '../utils/chartPaletteCatalog';

type Props = {
  currentPalette?: ChartPaletteId | string;
  onApplyLayoutPreset?: (preset: LayoutPreset) => void;
  onResetLayout?: () => void;
  hideLayout?: boolean;
  widgetCount?: number;
  widgets?: WidgetInstance[];
  onPaletteChange?: (paletteId: ChartPaletteId) => void;
};

function PaletteSwatch({ colors }: { colors: readonly string[] }) {
  return (
    <span className="ml-2 inline-flex items-center gap-0.5 align-middle">
      {colors.map((color) => (
        <span
          key={color}
          className="size-2.5 rounded-[2px] border border-border"
          style={{ backgroundColor: color }}
        />
      ))}
    </span>
  );
}

export function DashboardStyleMenu({
  currentPalette = DEFAULT_CHART_PALETTE_ID,
  onApplyLayoutPreset,
  onResetLayout,
  hideLayout = false,
  widgetCount = 0,
  widgets = [],
  onPaletteChange,
}: Props) {
  const t = useTranslations('dashboards');

  // Auto-detected best fit for the current widget mix — same scorer as the
  // Layouts tab in Add Block, surfaced here too so whichever entry point a
  // user reaches for gets the same recommendation instead of two silently
  // divergent notions of "best layout".
  const recommendedId = useMemo(() => suggestLayoutPreset(widgets)?.id ?? null, [widgets]);
  const showLayout = !hideLayout && Boolean(onApplyLayoutPreset);

  const activePalette =
    CHART_PALETTE_CATALOG.find((p) => p.id === currentPalette) ??
    CHART_PALETTE_CATALOG.find((p) => p.id === DEFAULT_CHART_PALETTE_ID)!;

  return (
    <AicserUi>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 shrink-0 gap-1 px-2 text-text-secondary"
            aria-label={t('style_menu_label')}
          >
            <Palette />
            <PaletteSwatch colors={activePalette.colors.slice(0, 4)} />
            <ChevronDown className="size-2.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="max-h-96">
          <DropdownMenuLabel>{t('style_colors_group')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={String(currentPalette)}
            onValueChange={(id) => onPaletteChange?.(id as ChartPaletteId)}
          >
            {CHART_PALETTE_CATALOG.map((palette) => (
              <DropdownMenuRadioItem key={palette.id} value={palette.id}>
                {t(palette.labelKey as 'palette_default')}
                <PaletteSwatch colors={palette.colors} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {showLayout ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t('style_layout_group')}</DropdownMenuLabel>
              {LAYOUT_PRESETS.map((preset) => (
                <DropdownMenuItem key={preset.id} onSelect={() => onApplyLayoutPreset?.(preset)}>
                  <span className="inline-flex items-center gap-1.5">
                    {t(preset.nameKey as 'preset_executive')}
                    {preset.id === recommendedId ? (
                      <Star className="size-2.5 fill-current text-brand" aria-label={t('layout_preset_recommended')} />
                    ) : null}
                  </span>
                </DropdownMenuItem>
              ))}
              {onResetLayout && widgetCount > 0 ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={onResetLayout}>{t('reset_page_layout')}</DropdownMenuItem>
                </>
              ) : null}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </AicserUi>
  );
}
