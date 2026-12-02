/**
 * Configuration for chart rendering
 * Centralized colors, defaults, and chart settings
 */

import { formatAxisLabel, formatNumber, makeCategoryLabelFormatter } from '../utils/numberFormatter';
import { formatNumber as formatLocaleNumber } from '@/utils/localeFormat';
import type { ConditionalFormattingRule } from '../Properties/ConditionalFormattingEditor';

/** Format a value for axis labels/tooltips based on the widget's valueFormat setting. */
/** The chart's number settings a format reads: currency symbol and fixed decimals. */
export type NumberStyle = { currencySymbol?: string; valueDecimals?: number };

export function formatByValueFormat(
  value: unknown,
  valueFormat?: string,
  style?: string | NumberStyle,
): string {
  const num = Number(value);
  if (isNaN(num)) return String(value ?? '');
  const opts: NumberStyle = typeof style === 'string' ? { currencySymbol: style } : style || {};
  const fixed = typeof opts.valueDecimals === 'number' ? opts.valueDecimals : undefined;
  switch (valueFormat) {
    case 'compact': return formatNumber(num, { compact: true, decimals: fixed ?? 1 });
    // Any currency: the symbol the chart's author chose ("€", "៛", "CHF "), "$" when none.
    case 'currency':
      return formatNumber(num, { currency: true, currencySymbol: opts.currencySymbol || '$', compact: true, decimals: fixed ?? 1 });
    // Delegate to the shared formatter (same as Stat/tooltip formatting) so a percent
    // metric stored as a unit-interval ratio (e.g. 0.15) is scaled to 15% consistently
    // everywhere, instead of this axis/label path alone rendering it as "0.15%".
    case 'percent': return formatNumber(num, { percent: true, decimals: fixed ?? 1, compact: false });
    case 'full':
      return fixed === undefined
        ? formatLocaleNumber(num)
        : formatLocaleNumber(num, { minimumFractionDigits: fixed, maximumFractionDigits: fixed });
    default:
      return fixed === undefined ? formatAxisLabel(num) : formatNumber(num, { compact: true, decimals: fixed });
  }
}

/** Temporary override for surfaces that always paint charts on a light paper (e.g. docs). */
let darkModeOverride: boolean | null = null;

export function setDarkModeOverride(value: boolean | null) {
  darkModeOverride = value;
}

// Helper to check if dark mode is active
export const isDark = () => {
  if (darkModeOverride !== null) return darkModeOverride;
  if (typeof window === 'undefined') return false;
  const html = document.documentElement;
  const body = document.body;
  const dataTheme = html.getAttribute('data-theme') || body.getAttribute('data-theme');
  if (dataTheme === 'dark') return true;
  return html.classList.contains('dark') || body.classList.contains('dark');
};

// Color palettes for charts
// Categorical sets sized for up to ~20 series (Tableau 20 / ColorBrewer guidance).
// Brand teal leads "default"; hues stay maximally distinct (not sequential tints).
export const COLOR_PALETTES = {
  // Slots 1-8 are validated as a set (dataviz six checks: lightness band, chroma floor, CVD and
  // normal-vision separation of adjacent pairs) on the light surface; DEFAULT_DARK steps the same
  // hues for the dark surface. Brand teal leads, deepened from #00c2cb (2.1:1 on white). The old
  // order put three near-identical teals in the first 16 slots and failed four checks.
  default: [
    '#0e9aa7', // Teal (brand)
    '#eb6834', // Orange
    '#2a78d6', // Blue
    '#eda100', // Yellow
    '#e87ba4', // Magenta
    '#008300', // Green
    '#6250d6', // Violet
    '#e34948', // Red
    // Past eight series identity gets hard to read; these only keep long series lists distinct.
    '#9c755f', // Brown
    '#79706e', // Charcoal
    '#a0cbe8', // Sky
    '#d4a6c8', // Lilac
    '#8cd17d', // Light green
    '#ffbe7d', // Peach
    '#499894', // Dark teal
    '#bab0ac', // Gray
    '#d37295', // Rose
    '#86bcb6', // Light teal
    '#b07aa1', // Mauve
    '#ff9da7', // Pink
  ],
  vibrant: [
    '#00c2cb', '#ff5e5e', '#ffbd39', '#454ade', '#48bb78',
    '#ed8936', '#805ad5', '#0bc5ea', '#f56565', '#667eea',
    '#38a169', '#dd6b20', '#d53f8c', '#3182ce', '#d69e2e',
    '#319795', '#e53e3e', '#5a67d8', '#68d391', '#f6ad55',
  ],
  cool: [
    '#00c2cb', '#3498db', '#5dade2', '#2980b9', '#1abc9c',
    '#48c9b0', '#7fb3d5', '#2471a3', '#76d7c4', '#5499c7',
    '#1f618d', '#17a2b8', '#5d6d7e', '#85c1e9', '#148f77',
    '#2e86ab', '#aed6f1', '#1a5276', '#73c6b6', '#2874a6',
  ],
  warm: [
    '#f39c12', '#e74c3c', '#e67e22', '#c0392b', '#d35400',
    '#f5b041', '#ec7063', '#dc7633', '#f1948a', '#af601a',
    '#cb4335', '#e59866', '#922b21', '#b9770e', '#cd6155',
    '#a04000', '#f0b27a', '#7b241c', '#d68910', '#943126',
  ],
  nature: [
    '#27ae60', '#1abc9c', '#2ecc71', '#16a085', '#52be80',
    '#148f77', '#229954', '#76d7c4', '#196f3d', '#48c9b0',
    '#1d8348', '#0e6655', '#82e0aa', '#117a65', '#145a32',
    '#45b39d', '#239b56', '#0b5345', '#a9dfbf', '#28b463',
  ],
  corporate: [
    '#00c2cb', '#2c3e50', '#34495e', '#5d6d7e', '#1abc9c',
    '#2980b9', '#85929e', '#16a085', '#1a5276', '#7f8c8d',
    '#212f3d', '#5499c7', '#566573', '#148f77', '#283747',
    '#aab7b8', '#1c2833', '#5dade2', '#707b7c', '#154360',
  ],
  pastel: [
    '#7fdbda', '#ff9ff3', '#feca57', '#ff6b6b', '#48dbfb',
    '#1dd1a1', '#54a0ff', '#5f27cd', '#ff9f43', '#c8d6e5',
    '#ff9ff3', '#00d2d3', '#ff6b81', '#7bed9f', '#70a1ff',
    '#eccc68', '#a29bfe', '#fd79a8', '#55efc4', '#74b9ff',
  ],
  infographic: [
    '#00c2cb', '#ffcc00', '#ff6666', '#66cc99', '#9966ff',
    '#ff9933', '#3399ff', '#cc33ff', '#33cc33', '#ff3366',
    '#006699', '#ff9900', '#6699ff', '#99cc33', '#cc6699',
    '#33cccc', '#ff6633', '#6666cc', '#99ff66', '#666666',
  ],
  spectrum: [
    '#4dc3ff', '#44d7b6', '#6dd400', '#ffcf00', '#ff9f00',
    '#ff5b5b', '#e02020', '#fa6400', '#f7b500', '#0091ff',
    '#6236ff', '#b620e0', '#6dd400', '#32c5ff', '#44d7b6',
    '#f7b500', '#fa6400', '#e02020', '#6b52ff', '#00c2cb',
  ],
  // Okabe & Ito (2008) / "Wong 2011" — the categorical set recommended by
  // Nature Methods and widely treated as the accessibility baseline (also
  // Tableau's own "Color Blind Safe" preset draws from it). Reliable
  // distinction under all three common CVD types tops out around 8 hues —
  // an inherent limit of color-only encoding, not a gap in this set — so it
  // repeats as tint/shade pairs of the same 8 hues to reach 20 rather than
  // introducing new hues that would erode that guarantee.
  colorblindSafe: [
    '#E69F00', '#56B4E9', '#009E73', '#F0E442',
    '#0072B2', '#D55E00', '#CC79A7', '#000000',
    '#F2C36B', '#8ECDEF', '#4DBE9D', '#F5EC7A',
    '#4D96C2', '#E08A4D', '#D9A0BF', '#595959',
    '#B37A00', '#2E86AB', '#00654A', '#B5A800',
  ],
  // Single-hue sequential (brand teal, light -> dark) — for series that are
  // ranked/ordinal (e.g. a ranked bar chart, a single-metric heatmap-style
  // breakdown) rather than categorical, where distinct hues would falsely
  // imply the categories are unrelated. Standard ColorBrewer sequential
  // construction: constant hue, monotonic lightness ramp.
  monochrome: [
    '#e6fbfc', '#d0f6f8', '#b9f0f3', '#a3ebee', '#8ce5e9',
    '#76e0e4', '#5fdadf', '#49d5da', '#32cfd5', '#1ccad0',
    '#00c2cb', '#00b0b8', '#009ea5', '#008c93', '#007a80',
    '#00686d', '#00565a', '#004447', '#003234', '#002021',
  ],
};

/** First / fallback series color — brand teal (not ECharts default blue). */
export const BRAND_SERIES_FALLBACK = COLOR_PALETTES.default[0];

/** The default palette's first eight slots stepped for the dark surface (validated against #161b22). */
const DEFAULT_DARK = ['#109fab', '#d95926', '#3987e5', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];

// Generates a set of distinct colors using golden angle distribution for maximum hue diversity
export const generateDiversePalette = (count: number): string[] => {
  const colors: string[] = [];
  for (let i = 0; i < count; i++) {
    const hue = (200 + (i * 137.508)) % 360;
    const saturation = 60 + (i % 2) * 10;
    const lightness = 50 + (i % 3) * 5;
    colors.push(`hsl(${hue}, ${saturation}%, ${lightness}%)`);
  }
  return colors;
};

/** Get colors from palette name; extends past 20 with golden-angle hues when needed. */
export const getColorsFromPalette = (paletteName: string, count?: number): string[] => {
  const named = COLOR_PALETTES[paletteName as keyof typeof COLOR_PALETTES];
  const palette =
    paletteName === 'default' && named && isDark() ? [...DEFAULT_DARK, ...named.slice(DEFAULT_DARK.length)] : named;

  if (paletteName === 'diverse' && count) {
    return generateDiversePalette(count);
  }

  if (palette && count && count > palette.length) {
    const extended = [...palette];
    for (let i = palette.length; i < count; i++) {
      const hue = (200 + (i * 137.508)) % 360;
      const sat = 58 + (i % 3) * 8;
      const light = 46 + (i % 2) * 8;
      extended.push(`hsl(${hue}, ${sat}%, ${light}%)`);
    }
    return extended;
  }

  return palette ? [...palette] : [...COLOR_PALETTES.default];
};

// Colours nobody chose: ECharts' own defaults, and the first slots of Aicser's previous default
// palette (baked into charts saved before 2026-10-30). Both are remapped to the current palette.
const ECHARTS_DEFAULT_PALETTE = new Set(
  [
    '#5470c6', '#91cc75', '#fac858', '#ee6666', '#73c0de', '#3ba272', '#fc8452', '#9a60b4', '#ea7ccc', '#48b8d0',
    '#00c2cb', '#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc949', '#af7aa1',
  ].map((c) => c.toLowerCase()),
);

function normalizeHexColor(color: unknown): string | null {
  if (typeof color !== 'string') return null;
  const c = color.trim().toLowerCase();
  return c.startsWith('#') ? c : null;
}

function shouldReplaceChartColor(color: unknown): boolean {
  const hex = normalizeHexColor(color);
  if (!hex) return false;
  return ECHARTS_DEFAULT_PALETTE.has(hex);
}

function isForecastCiHelperSeries(series: Record<string, unknown> | null | undefined): boolean {
  if (!series || typeof series !== 'object') return false;
  if (series._forecastCiHelper) return true;
  const n = String(series.name || '').toLowerCase();
  return (
    n === '_ci_lower' ||
    n === '95% interval' ||
    n.includes('confidence') ||
    n === 'lower bound' ||
    series.stack === 'ci' ||
    series.stack === 'confidence-band'
  );
}

/**
 * Apply Aicser categorical palette to an ECharts option (chat + dashboard).
 * Sets top-level `color` and remaps locked ECharts-default series/bar colors.
 * Forecast CI helper series keep their transparent / band colors — remapping
 * them to brand hues collapses the stacked certainty band into an invisible
 * or solid fill (legend still showed "95% interval").
 */
export function applyAicserChartColors<T extends Record<string, any>>(
  config: T,
  paletteName: string = 'default',
  seriesCount?: number,
): T {
  if (!config || typeof config !== 'object') return config;
  const need = Math.max(seriesCount || 0, 20);
  const colors = getColorsFromPalette(paletteName, need);
  const next: Record<string, any> = { ...config };

  // Preserve explicit non-default palette slots (e.g. transparent + rgba CI band).
  if (Array.isArray(config.color) && config.color.length > 0) {
    next.color = config.color.map((c: unknown, i: number) => {
      if (c == null || c === '') return colors[i % colors.length];
      if (typeof c === 'string' && (c === 'transparent' || c.startsWith('rgba') || c.startsWith('rgb'))) {
        return c;
      }
      return shouldReplaceChartColor(c) ? colors[i % colors.length] : c;
    });
    while (next.color.length < Math.min(need, 8)) {
      next.color.push(colors[next.color.length % colors.length]);
    }
  } else {
    next.color = [...colors];
  }

  const remapItemStyle = (itemStyle: any, index: number) => {
    if (!itemStyle || typeof itemStyle !== 'object') return itemStyle;
    if (itemStyle.color && !shouldReplaceChartColor(itemStyle.color)) return itemStyle;
    if (itemStyle.opacity === 0 || itemStyle.color === 'transparent') return itemStyle;
    return { ...itemStyle, color: colors[index % colors.length] };
  };

  if (Array.isArray(next.series)) {
    next.series = next.series.map((series: any, si: number) => {
      if (!series || typeof series !== 'object') return series;
      if (isForecastCiHelperSeries(series)) return series;
      const s = { ...series };
      if (s.itemStyle) s.itemStyle = remapItemStyle(s.itemStyle, si);
      if (Array.isArray(s.data)) {
        s.data = s.data.map((d: any, di: number) => {
          if (!d || typeof d !== 'object' || Array.isArray(d)) return d;
          if (!d.itemStyle) return d;
          return { ...d, itemStyle: remapItemStyle(d.itemStyle, di) };
        });
      }
      return s;
    });
  }

  return next as T;
}

export function seriesColorAt(index: number, paletteName: string = 'default'): string {
  const colors = getColorsFromPalette(paletteName);
  return colors[Math.max(0, index) % colors.length] || BRAND_SERIES_FALLBACK;
}

export function categoryColor(
  category: string,
  categories: string[],
  catColors?: Record<string, string> | null,
  paletteName: string = 'default',
): string {
  const mapped = catColors?.[category];
  if (mapped && !shouldReplaceChartColor(mapped)) return mapped;
  const idx = categories.indexOf(category);
  return seriesColorAt(idx >= 0 ? idx : 0, paletteName);
}

export const CHART_COLORS = {
  primary: COLOR_PALETTES.default[0],
  secondary: [...COLOR_PALETTES.default],
  get text() {
    const dark = isDark();
    return {
      primary: dark ? '#e6edf3' : '#24292f',
      secondary: dark ? '#8b949e' : '#57606a',
      muted: dark ? '#484f58' : '#8b949e',
    };
  },
  get border() {
    const dark = isDark();
    return {
      light: dark ? '#30363d' : '#e1e4e8',
      lighter: dark ? '#21262d' : '#f1f3f5',
    };
  },
  get background() {
    return isDark() ? '#0d1117' : '#fff';
  },
  gradient: {
    start: '#00c2cb',
    end: '#2ed3db',
  },
};

export const DEFAULT_CHART_CONFIG = {
  showLegend: true,
  showDataLabel: false,
  showGridline: true,
  showAxis: true,
  showYAxisLegend: true,
  smooth: true,
  stacked: false,
  innerRadius: 0,
  showPoints: true,
  barChartType: 'vertical' as const, // Use const assertion for proper typing
  barStackMode: 'none' as const, // Default stack mode
  lineChartType: 'line' as const, // Default line chart type
  lineStackMode: 'none' as const, // Default line chart stack mode
};

export type ChartValueFormat = 'auto' | 'compact' | 'currency' | 'percent' | 'full';
/** Symbol for the 'currency' value format; '$' when unset. */
export type CurrencySymbol = string;

/** Solid grey axis grid — used by dashboard widgets (not dashed/dotted). */
export const CHART_GRID_LINE_STYLE = {
  color: CHART_COLORS.border.light,
  type: 'solid' as const,
  width: 1,
};

import type { ChartDesign } from './chartDesign';

export interface ChartConfig {
  /** Symbol for the 'currency' value format ("€", "៛", "CHF "); '$' when unset. */
  currencySymbol?: string;
  /** Fixed decimal places for values; automatic when unset. */
  valueDecimals?: number;
  showLegend?: boolean;
  showDataLabel?: boolean;
  showGridline?: boolean;
  /** @deprecated Legacy X/Y axis toggle, read as a fallback by resolveAxisVisibility(). Write `axis` instead. */
  showAxis?: boolean;
  /**
   * Canonical per-axis visibility — replaces the fragile showAxis /
   * showHAxisLabels / showHAxisLine precedence chain. New writes should only
   * set this; resolveAxisVisibility() migrates older saved widgets that only
   * have the legacy flags below.
   */
  axis?: {
    x?: { visible?: boolean };
    y?: { visible?: boolean };
  };
  showTrendLine?: boolean;
  showAverageLine?: boolean;
  showAnomalies?: boolean;
  referenceLines?: Array<{ value?: number; label?: string; color?: string; style?: string }>;
  showYAxisLegend?: boolean;
  smooth?: boolean;
  stacked?: boolean;
  innerRadius?: number;
  showPoints?: boolean;
  legendPosition?: LegendPosition;
  legendFontSize?: number;
  legendFontWeight?: number | string;
  axisLabelFontSize?: number;
  axisLabelColor?: string;
  gridLineOpacity?: number;
  lineWidth?: number;
  symbolSize?: number;
  gridTop?: number;
  gridBottom?: number;
  gridLeft?: number;
  gridRight?: number;
  xAxisLabel?: string;
  yAxisLabel?: string;
  yAxisSecondaryLabel?: string;
  backgroundColor?: string;
  titleColor?: string;
  titleFontWeight?: string | number;
  barChartType?: 'vertical' | 'horizontal' | 'combo-line'; // Bar chart orientation
  barStackMode?: 'none' | 'stacked' | 'stacked-100'; // Bar chart stacking mode
  lineChartType?: 'line' | 'smooth' | 'step'; // Line chart type variations
  lineStackMode?: 'none' | 'stacked' | 'stacked-100'; // Line chart stacking mode

  // New Axis Properties
  showVAxisLabels?: boolean;
  vAxisLabelSlant?: 'none' | 'right-diagonal' | 'left-diagonal' | 'up' | 'down';
  vAxisFontSize?: number;
  vAxisColor?: string;
  vAxisBold?: boolean;
  vAxisItalic?: boolean;
  vAxisStrikethrough?: boolean;
  vAxisUnderline?: boolean;
  showVAxisLine?: boolean;

  showHAxisLabels?: boolean;
  /** X label angle in degrees (-90…90); wins over hAxisLabelSlant. */
  hAxisLabelRotate?: number;
  hAxisLabelSlant?: 'none' | 'right-diagonal' | 'left-diagonal' | 'up' | 'down';
  hAxisFontSize?: number;
  hAxisColor?: string;
  /** Override ECharts' own auto-hide-on-overlap heuristic for x-axis category labels
   * (default 'auto' for vertical bars/lines can decide a label doesn't fit and silently
   * drop it, even with just one category, if its width estimate is off) — pass 0 to
   * force every label to render regardless. Undefined preserves today's default. */
  hAxisLabelInterval?: number | 'auto';
  hAxisBold?: boolean;
  hAxisItalic?: boolean;
  hAxisStrikethrough?: boolean;
  hAxisUnderline?: boolean;
  showHAxisLine?: boolean;
  /** Dashboard grid tiles — tighter chrome so axes/labels survive small card sizes */
  isDashboardWidget?: boolean;
  /** Extra-dense rendering used by immutable dashboard snapshots in feed cards. */
  isFeedPreview?: boolean;
  /**
   * Value display format applied to tooltips and (optionally) axis labels.
   * 'compact' → 1.2K / 3.4M
   * 'currency' → $1,234
   * 'percent' → 12.3%
   * 'full' → 1,234,567  (no abbreviation)
   * undefined / 'auto' → compact (legacy default for axis), full for tooltips
   */
  valueFormat?: ChartValueFormat;
  /** Optional per-series display formats, keyed by metric field/label/series name. */
  metricFormats?: Record<string, ChartValueFormat>;
  /** Same rule engine as Table/Stat conditional formatting, applied per bar — a bar that
   * breaches a rule's threshold renders in that rule's color. Matched by series name. */
  conditionalFormatting?: ConditionalFormattingRule[];
  /** Widget-level border width in pixels (0 = none) */
  borderWidth?: number;
  /** Widget-level border color */
  borderColor?: string;
  /** Widget-level box shadow preset */
  boxShadow?: 'sm' | 'md' | 'lg';
  /**
   * Declarative presentation layer (axes scale, marks, ranked labels, templates).
   * Compiled onto the ECharts option via compileDesignToEcharts — see chartDesign.ts.
   */
  design?: ChartDesign;
}

/**
 * Single source of truth for whether the X/Y axis (line + labels) renders.
 *
 * Historically three flags fought over this per axis — `showHAxisLabels`,
 * `showHAxisLine`, and a legacy `showAxis` covering both axes — each
 * consumer re-deriving its own fallback chain. Reads now go through here:
 * the new canonical `axis.x.visible` / `axis.y.visible` wins when set,
 * otherwise the legacy flags are migrated on the fly so widgets saved
 * before this change keep rendering exactly as before. `showVAxisLine` is
 * intentionally left out — it was never part of this precedence chain (no
 * UI ever wrote it) and defaults to hidden independent of this toggle.
 */
export function resolveAxisVisibility(config: ChartConfig): { x: boolean; y: boolean } {
  if (config.axis?.x?.visible !== undefined || config.axis?.y?.visible !== undefined) {
    return {
      x: config.axis?.x?.visible ?? true,
      y: config.axis?.y?.visible ?? true,
    };
  }
  return {
    x: (config.showHAxisLabels ?? config.showHAxisLine ?? config.showAxis) !== false,
    y: (config.showVAxisLabels ?? config.showAxis) !== false,
  };
}

export interface ChartData {
  x: any[];
  y: any[];
  series?: { name: string; data: any[] }[];
  secondarySeries?: { name: string; data: any[] }[];
  group_field?: any[];
  /** Scalar value for gauge/single-metric charts. */
  value?: number | null;
  /** Category labels for treemap / series-based builders. */
  categories?: string[];
  /** Raw heatmap cell tuples [xLabel, yLabel, value] for heatmap charts. */
  heatmap?: Array<[string, string, number]>;
  /** Histogram value ranges [from, to], one per bar. */
  bins?: number[][];
  /** Second measure (bullet target). */
  y2?: any[];
}

const applyTextDecorations = (text: string, underline?: boolean, strikethrough?: boolean) => {
  if (!underline && !strikethrough) {
    return text;
  }

  const underlineChar = '\u0332';
  const strikethroughChar = '\u0336';

  return text
    .split('')
    .map((char) => {
      if (char.trim() === '') {
        return char;
      }

      let decorated = char;
      if (underline) {
        decorated += underlineChar;
      }
      if (strikethrough) {
        decorated += strikethroughChar;
      }
      return decorated;
    })
    .join('');
};

export const getBaseTooltipConfig = (type: string, opts?: { appendToBody?: boolean }) => {
  const appendToBody = opts?.appendToBody ?? false;
  const dark = isDark();
  const isItemTrigger = ['pie', 'donut', 'funnel', 'heatmap'].includes(type);
  const isLineFamily = ['line', 'area'].includes(type);
  const borderColor = CHART_COLORS.border.light;

  return {
    trigger: isItemTrigger ? 'item' : 'axis',
    confine: !appendToBody,
    appendToBody,
    className: 'dashboard-chart-tooltip',
    renderMode: 'html' as const,
    backgroundColor: dark ? 'rgba(22, 27, 34, 0.97)' : 'rgba(255, 255, 255, 0.98)',
    borderColor,
    borderWidth: 1,
    borderRadius: 8,
    padding: [10, 14],
    textStyle: { color: CHART_COLORS.text.primary, fontSize: 13, lineHeight: 20 },
    extraCssText: `box-shadow: 0 8px 24px rgba(0,0,0,${dark ? '0.45' : '0.14'}); backdrop-filter: blur(8px); z-index: 99999 !important; pointer-events: none;`,
    transitionDuration: 0.15,
    axisPointer: isItemTrigger
      ? undefined
      : {
          type: isLineFamily ? 'cross' : 'shadow',
          snap: true,
          crossStyle: {
            color: CHART_COLORS.primary,
            width: 1,
            type: 'dashed' as const,
            opacity: 0.85,
          },
          lineStyle: {
            color: CHART_COLORS.primary,
            width: 1,
            type: 'dashed' as const,
            opacity: 0.85,
          },
          shadowStyle: {
            color: dark ? 'rgba(0, 194, 203, 0.14)' : 'rgba(0, 194, 203, 0.1)',
          },
          label: {
            backgroundColor: dark ? '#21262d' : '#f6f8fa',
            borderColor,
            borderWidth: 1,
            color: CHART_COLORS.text.primary,
            fontSize: 11,
            padding: [4, 6],
          },
        },
  };
};

/** Dim non-hovered series/points (Tableau-style focus). */
export const getCartesianBlur = (): Record<string, unknown> => ({
  itemStyle: { opacity: 0.22 },
  lineStyle: { opacity: 0.18 },
  areaStyle: { opacity: 0.08 },
});

/** Shared hover emphasis for cartesian series (bar / line / area). */
export const getCartesianEmphasis = (
  kind: 'bar' | 'line' | 'area',
  lineWidth = 3,
): Record<string, unknown> => {
  if (kind === 'bar') {
    return {
      focus: 'self',
      blurScope: 'coordinateSystem',
      itemStyle: {
        opacity: 1,
        shadowBlur: 12,
        shadowOffsetY: 2,
        shadowColor: isDark() ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.18)',
      },
    };
  }
  return {
    focus: 'series',
    blurScope: 'coordinateSystem',
    scale: true,
    scaleSize: kind === 'area' ? 6 : 8,
    lineStyle: { width: lineWidth + 1.5 },
    itemStyle: { borderWidth: 2, borderColor: CHART_COLORS.background },
  };
};

/**
 * Legend placement: a side (top, bottom, left, right) and where along it (start, center, end).
 * Older charts saved just a side ("top"), which reads as its first spot (top-left, left-middle).
 */
export type LegendPosition =
  | 'top' | 'bottom' | 'left' | 'right' | 'hide'
  | 'top-left' | 'top-center' | 'top-right'
  | 'middle-left' | 'middle-right'
  | 'bottom-left' | 'bottom-center' | 'bottom-right';

export function legendPlacement(position?: string): { side: 'top' | 'bottom' | 'left' | 'right' | 'hide'; align: 'start' | 'center' | 'end' } {
  switch (position) {
    case 'hide': return { side: 'hide', align: 'start' };
    case 'bottom': case 'bottom-left': return { side: 'bottom', align: 'start' };
    case 'bottom-center': return { side: 'bottom', align: 'center' };
    case 'bottom-right': return { side: 'bottom', align: 'end' };
    case 'left': case 'middle-left': return { side: 'left', align: 'center' };
    case 'right': case 'middle-right': return { side: 'right', align: 'center' };
    case 'top-center': return { side: 'top', align: 'center' };
    case 'top-right': return { side: 'top', align: 'end' };
    default: return { side: 'top', align: 'start' };
  }
}

/** The side a legend takes space from, for grid and pie layout ('hide' when off). */
export function legendSide(config: { showLegend?: boolean; legendPosition?: string } | undefined): string {
  return config?.showLegend === false ? 'hide' : legendPlacement(config?.legendPosition || 'top').side;
}

export const getBaseLegendConfig = (showLegend: boolean, type: string, config?: ChartConfig) => {
  // showLegend=false must always win — a leftover/explicit legendPosition
  // shouldn't resurrect a legend the user just turned off (previously
  // `legendPosition || (...)` let a truthy position override showLegend=false).
  const position = showLegend === false ? 'hide' : (config?.legendPosition || 'top');
  const feedPreview = config?.isFeedPreview === true;

  if (position === 'hide') {
    return { show: false };
  }

  const base = {
    show: true,
    icon: 'circle',
    itemWidth: feedPreview ? 7 : 10,
    itemHeight: feedPreview ? 7 : 10,
    itemGap: feedPreview ? 10 : 24,
    textStyle: {
      color:
        config?.axisLabelColor === 'default'
          ? CHART_COLORS.text.secondary
          : (config?.axisLabelColor ?? CHART_COLORS.text.secondary),
      fontSize: config?.legendFontSize ?? config?.axisLabelFontSize ?? 12,
      fontWeight: config?.legendFontWeight ?? 'normal',
    },
    type: 'scroll',
  };

  const { side, align } = legendPlacement(position);
  const edge = feedPreview ? 4 : 10;
  const along = align === 'center' ? 'center' : align === 'end' ? undefined : edge;
  const layout =
    side === 'top' || side === 'bottom'
      ? {
          [side]: side === 'top' ? (feedPreview ? 0 : 5) : 5,
          ...(align === 'end' ? { right: edge } : { left: along }),
          orient: 'horizontal',
        }
      : {
          [side]: 5,
          top: align === 'center' ? 'middle' : align === 'end' ? undefined : 10,
          ...(align === 'end' ? { bottom: 10 } : {}),
          orient: 'vertical',
        };

  return {
    ...base,
    ...layout,
  };
};

export const getBaseGridConfig = (config: ChartConfig, data?: ChartData) => {
  const compact = config.isDashboardWidget === true;
  const feedPreview = config.isFeedPreview === true;
  const legendPos = legendSide(config);
  const axisVisibility = resolveAxisVisibility(config);
  const showXAxisLabels = axisVisibility.x;
  const showYAxisLabels = axisVisibility.y;
  const yAxisFontSize = config.vAxisFontSize ?? config.axisLabelFontSize ?? 11;
  const hasSecondary = data?.secondarySeries && data.secondarySeries.length > 0;
  const secondaryName = config.yAxisSecondaryLabel !== undefined ? config.yAxisSecondaryLabel : (hasSecondary ? data.secondarySeries?.[0]?.name : '');

  const xAxisLabelSlanted = xLabelRotate(config) !== 0;

  const yAxisLabelSlanted =
    config.vAxisLabelSlant === 'up' ||
    config.vAxisLabelSlant === 'down' ||
    config.vAxisLabelSlant === 'right-diagonal' ||
    config.vAxisLabelSlant === 'left-diagonal';

  // Base distances — slightly leaner in dashboard tiles; containLabel still expands for labels
  const pad = compact ? 4 : 0;
  // containLabel already makes room for the tick labels; a title needs one line more.
  const titleRoom = (size: number) => Math.round(size * 1.4) + 8;
  const baseBottom =
    (legendPos === 'bottom'
      ? 40
      : config.xAxisLabel
        ? titleRoom(config.axisLabelFontSize ?? 12)
        : feedPreview
          ? 14
          : compact
            ? 22
            : 20) + pad;
  const baseLeft =
    (legendPos === 'left'
      ? 80
      : config.yAxisLabel
        ? titleRoom(config.axisLabelFontSize ?? 12)
        : compact
          ? 16
          : 20) + pad;
  const baseTop =
    (legendPos === 'top' ? (feedPreview ? 20 : compact ? 38 : 45) : feedPreview ? 4 : compact ? 14 : 20) + pad;
  const baseRight = (legendPos === 'right' ? 80 : feedPreview ? 6 : compact ? 14 : 20) + pad;

  const extraBottom = showXAxisLabels ? (xAxisLabelSlanted ? (compact ? 18 : 14) : compact ? 10 : 8) : 0;
  const extraLeft = showYAxisLabels
    ? yAxisLabelSlanted
      ? Math.max(22, Math.round(yAxisFontSize * 2.1)) + (compact ? 4 : 0)
      : Math.max(10, Math.round(yAxisFontSize)) + (compact ? 2 : 0)
    : 0;

  // Values printed past the end of horizontal bars need room beyond the longest bar.
  const labelsPastBarEnd =
    config.barChartType === 'horizontal' &&
    config.showDataLabel === true &&
    (!(config as { dataLabelPosition?: string }).dataLabelPosition ||
      (config as { dataLabelPosition?: string }).dataLabelPosition === 'end') &&
    (config as { design?: { labels?: { valueOnBar?: boolean } } }).design?.labels?.valueOnBar !== true;
  const extraRight = (secondaryName && secondaryName !== '' ? 45 : 0) + (labelsPastBarEnd ? 56 : 0);

  return {
    top: config.gridTop ?? baseTop,
    bottom: config.gridBottom ?? baseBottom + extraBottom,
    left: config.gridLeft ?? baseLeft + extraLeft,
    right: config.gridRight ?? baseRight + extraRight,
    containLabel: true,
  };
};


// ── Axis title placement ────────────────────────────────────────────────────
// An axis title sits just beyond the axis's widest label (Power BI / Excel / Datawrapper), so it
// never overlaps long labels ("$1,250,000", slanted dates) and doesn't float away when the
// labels are hidden. Widths are estimated from the labels actually drawn.

/** Rough rendered width of a label: ~0.6em per character in the UI font. */
export function estimateLabelWidth(text: string, fontSize: number): number {
  return Math.ceil(String(text).length * fontSize * 0.6);
}

const SLANT_DEGREES: Record<string, number> = { up: -90, down: 90, 'right-diagonal': 45, 'left-diagonal': -45 };

/** Degrees the axis labels are turned (0 when level). */
export function labelRotation(slant?: string): number {
  return (slant && SLANT_DEGREES[slant]) || 0;
}

/** X label angle: the degrees the author set, else an older named slant. */
export function xLabelRotate(config: { hAxisLabelRotate?: number; hAxisLabelSlant?: string }): number {
  return typeof config.hAxisLabelRotate === 'number' ? config.hAxisLabelRotate : labelRotation(config.hAxisLabelSlant);
}

/**
 * Distance from the axis line to its title. `extent` is how far the labels reach away from the
 * axis: their width for a vertical (value) axis, their height for a category axis.
 */
export function axisTitleGap(opts: {
  labelsShown: boolean;
  labels: string[];
  fontSize: number;
  labelMargin: number;
  rotate: number;
  vertical: boolean;
}): number {
  if (!opts.labelsShown || opts.labels.length === 0) return 12;
  const widest = Math.max(...opts.labels.map((l) => estimateLabelWidth(l, opts.fontSize)));
  const rad = (Math.abs(opts.rotate) * Math.PI) / 180;
  const extent = opts.vertical
    ? widest * Math.cos(rad) + opts.fontSize * Math.sin(rad)
    : widest * Math.sin(rad) + opts.fontSize * Math.cos(rad);
  return Math.ceil(extent + opts.labelMargin + 8);
}

/** The value-axis tick labels the chart will show, approximated from the data's range. */
function valueAxisSampleLabels(data: ChartData | undefined, format: (v: number) => string): string[] {
  const values: number[] = [];
  for (const s of [...(data?.series || []), ...(data?.secondarySeries || [])]) {
    for (const v of s?.data || []) {
      const n = Number(Array.isArray(v) ? v[1] : v);
      if (Number.isFinite(n)) values.push(n);
    }
  }
  for (const v of data?.y || []) {
    const n = Number(v);
    if (Number.isFinite(n)) values.push(n);
  }
  if (!values.length) return [];
  const max = Math.max(...values);
  const min = Math.min(...values, 0);
  // A "nice" top tick is at most ~2x the max; format both ends and the rounded top.
  const top = max === 0 ? 0 : Math.pow(10, Math.ceil(Math.log10(Math.abs(max)))) * Math.sign(max);
  return [format(max), format(min), format(top)];
}

export const getXAxisConfig = (data: ChartData, config: ChartConfig, chartType: string = 'bar') => {
  const compact = config.isDashboardWidget === true;
  const isHorizontalBar = config.barChartType === 'horizontal';
  const isPercentStacked = config.barStackMode === 'stacked-100' || config.lineStackMode === 'stacked-100';
  const isScatter = chartType === 'scatter';
  const hasXAxisTextDecoration = !!(config.hAxisUnderline || config.hAxisStrikethrough);
  const xAxisVisible = resolveAxisVisibility(config).x;
  const categoryLabel = makeCategoryLabelFormatter(
    isHorizontalBar || isScatter ? undefined : (data?.x as unknown[]),
    undefined,
    (config as { __booleanLabels?: { yes: string; no: string } }).__booleanLabels,
  );

  return {
    type: isHorizontalBar || isScatter ? 'value' : 'category',
    name: config.xAxisLabel,
    nameLocation: 'middle',
    nameGap: axisTitleGap({
      labelsShown: xAxisVisible,
      labels: isHorizontalBar || isScatter
        ? valueAxisSampleLabels(data, (v) =>
            config.valueFormat && config.valueFormat !== 'auto'
              ? formatByValueFormat(v, config.valueFormat, { ...config, valueDecimals: undefined })
              : formatAxisLabel(v),
          )
        : // Wrapped category labels are at most ~80px wide (see axisLabel.width below).
          (data?.x || []).map((v: unknown) => categoryLabel(v).slice(0, 14)),
      fontSize: config.hAxisFontSize ?? config.axisLabelFontSize ?? 11,
      labelMargin: compact ? 6 : 12,
      rotate: xLabelRotate(config),
      vertical: false,
    }),
    nameTextStyle: {
      color:
        config.axisLabelColor === 'default'
          ? CHART_COLORS.text.muted
          : (config.axisLabelColor ?? CHART_COLORS.text.muted),
      fontSize: config.axisLabelFontSize ?? 12,
    },
    data: isHorizontalBar || isScatter ? undefined : data?.x || [],
    min: isHorizontalBar && isPercentStacked ? 0 : undefined,
    max: isHorizontalBar && isPercentStacked ? 100 : undefined,
    axisLine: {
      show: xAxisVisible,
      lineStyle: { color: CHART_COLORS.border.light },
    },
    axisLabel: {
      show: xAxisVisible,
      color:
        config.hAxisColor ??
        (config.axisLabelColor === 'default'
          ? CHART_COLORS.text.secondary
          : (config.axisLabelColor ?? CHART_COLORS.text.secondary)),
      fontSize: config.hAxisFontSize ?? config.axisLabelFontSize ?? 11,
      fontWeight: config.hAxisBold ? 'bold' : 'normal',
      fontStyle: config.hAxisItalic ? 'italic' : 'normal',
      rotate: xLabelRotate(config),
      margin: compact ? 6 : 12,
      interval: config.hAxisLabelInterval ?? (isHorizontalBar ? undefined : 'auto'), // Auto-hide labels if they don't fit
      // Labels that would collide are dropped (a value axis too), never drawn over each other.
      hideOverlap: config.hAxisLabelInterval === undefined,
      // A value axis's first and last labels sit inside the plot instead of being cut at the edge.
      ...(isHorizontalBar || isScatter ? { alignMinLabel: 'left', alignMaxLabel: 'right' } : {}),
      // Level labels wrap onto two lines; turned labels stay on one line and are cut when long.
      overflow: isHorizontalBar ? undefined : hasXAxisTextDecoration ? 'none' : xLabelRotate(config) !== 0 ? 'truncate' : 'break',
      width: isHorizontalBar
        ? undefined
        : hasXAxisTextDecoration
          ? undefined
          : xLabelRotate(config) !== 0
            ? 120
            : compact
              ? undefined
              : 80,
      formatter: (value: any) => {
        const baseText = isHorizontalBar
          ? isPercentStacked && typeof value === 'number'
            ? `${value}%`
            : config.valueFormat && config.valueFormat !== 'auto'
              ? formatByValueFormat(value, config.valueFormat, { ...config, valueDecimals: undefined })
              : formatAxisLabel(value)
          : categoryLabel(value);

        return hasXAxisTextDecoration
          ? applyTextDecorations(baseText, config.hAxisUnderline, config.hAxisStrikethrough)
          : baseText;
      },
    },
    axisTick: { show: false },
    splitLine: {
      show: isHorizontalBar || isScatter ? config.showGridline !== false : false,
      lineStyle: {
        ...CHART_GRID_LINE_STYLE,
        opacity: config.gridLineOpacity ?? 0.6,
      },
    },
  };
};

export const getYAxisConfig = (config: ChartConfig, data?: ChartData) => {
  const compact = config.isDashboardWidget === true;
  // Horizontal bars put the categories on Y: dates read 'Jun 2024', booleans Yes / No.
  const yCategoryLabel = makeCategoryLabelFormatter(
    config.barChartType === 'horizontal' ? (data?.x as unknown[]) : undefined,
    undefined,
    (config as { __booleanLabels?: { yes: string; no: string } }).__booleanLabels,
  );
  const isHorizontalBar = config.barChartType === 'horizontal';
  const isPercentStacked = config.barStackMode === 'stacked-100' || config.lineStackMode === 'stacked-100';
  const hasYAxisTextDecoration = !!(config.vAxisUnderline || config.vAxisStrikethrough);
  const yAxisLabelSlanted =
    config.vAxisLabelSlant === 'up' ||
    config.vAxisLabelSlant === 'down' ||
    config.vAxisLabelSlant === 'right-diagonal' ||
    config.vAxisLabelSlant === 'left-diagonal';

  return {
    type: isHorizontalBar ? 'category' : 'value',
    name: config.yAxisLabel,
    nameLocation: 'middle',
    nameGap: axisTitleGap({
      labelsShown: (config.showVAxisLabels ?? config.showAxis) !== false,
      labels: isHorizontalBar
        ? // Category labels on a horizontal bar are cut at ~50px (axisLabel.width below).
          (data?.x || []).map((v: unknown) => yCategoryLabel(v).slice(0, compact ? 15 : 20))
        : valueAxisSampleLabels(data, (v) =>
            isPercentStacked
              ? `${v}%`
              : config.valueFormat && config.valueFormat !== 'auto'
                ? formatByValueFormat(v, config.valueFormat, { ...config, valueDecimals: undefined })
                : formatAxisLabel(v),
          ),
      fontSize: config.vAxisFontSize ?? config.axisLabelFontSize ?? 11,
      labelMargin: compact ? 8 : yAxisLabelSlanted ? 16 : 12,
      rotate: labelRotation(config.vAxisLabelSlant),
      vertical: true,
    }),
    nameRotate: 90,
    nameTextStyle: {
      color:
        config.axisLabelColor === 'default'
          ? CHART_COLORS.text.muted
          : (config.axisLabelColor ?? CHART_COLORS.text.muted),
      fontSize: config.axisLabelFontSize ?? 12,
    },
    data: isHorizontalBar ? data?.x || [] : undefined,
    splitNumber: isHorizontalBar ? undefined : 6,
    min: isPercentStacked && !isHorizontalBar ? 0 : undefined,
    max: isPercentStacked && !isHorizontalBar ? 100 : undefined,
    splitLine: {
      show: isHorizontalBar ? false : config.showGridline !== false,
      lineStyle: {
        ...CHART_GRID_LINE_STYLE,
        opacity: config.gridLineOpacity ?? 0.6,
      },
    },
    axisLine: {
      show: config.showVAxisLine ?? false, // Default to false for cleaner look as before
      lineStyle: { color: CHART_COLORS.border.light },
    },
    axisLabel: {
      show: config.showVAxisLabels ?? config.showAxis,
      color:
        config.vAxisColor ??
        (config.axisLabelColor === 'default'
          ? CHART_COLORS.text.muted
          : (config.axisLabelColor ?? CHART_COLORS.text.muted)),
      fontSize: config.vAxisFontSize ?? config.axisLabelFontSize ?? 11,
      fontWeight: config.vAxisBold ? 'bold' : 'normal',
      fontStyle: config.vAxisItalic ? 'italic' : 'normal',
      rotate:
        config.vAxisLabelSlant === 'up'
          ? -90
          : config.vAxisLabelSlant === 'down'
            ? 90
            : config.vAxisLabelSlant === 'right-diagonal'
              ? 45
              : config.vAxisLabelSlant === 'left-diagonal'
                ? -45
                : 0,
      formatter: (value: any) => {
        const baseText = isHorizontalBar
          ? yCategoryLabel(value)
          : isPercentStacked && typeof value === 'number'
            ? `${value}%`
            : config.valueFormat && config.valueFormat !== 'auto'
              ? formatByValueFormat(value, config.valueFormat, { ...config, valueDecimals: undefined })
              : formatAxisLabel(value);

        return hasYAxisTextDecoration
          ? applyTextDecorations(baseText, config.vAxisUnderline, config.vAxisStrikethrough)
          : baseText;
      },
      margin: compact ? 8 : yAxisLabelSlanted ? 16 : 12,
      interval: isHorizontalBar ? 0 : undefined, // Show all labels for horizontal bars
      hideOverlap: !isHorizontalBar,
      overflow: isHorizontalBar ? (hasYAxisTextDecoration ? 'none' : 'truncate') : undefined,
      // Room for 'Sep 2024' or a short name; longer names are cut (full text in the tooltip).
      width: isHorizontalBar ? (hasYAxisTextDecoration ? undefined : compact ? 90 : 120) : undefined,
    },
    axisTick: { show: false },
  };
};
