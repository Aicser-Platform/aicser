/**
 * White-label storefront colours (Layer 2). Same presets as Apps mini-app brand —
 * kept here so the public /tg storefront does not import EE modules.
 */
export type StorefrontBrandColor =
  | 'teal'
  | 'blue'
  | 'violet'
  | 'green'
  | 'orange'
  | 'rose'
  | 'amber'
  | 'slate';

/** RGB triplets for --ui-primary* tokens: base, hover, active. */
export const STOREFRONT_BRAND_COLORS: Record<StorefrontBrandColor, [string, string, string]> = {
  teal: ['0 194 203', '5 137 144', '30 119 124'],
  blue: ['96 165 250', '59 130 246', '37 99 235'],
  violet: ['167 139 250', '139 92 246', '124 58 237'],
  green: ['74 222 128', '34 197 94', '22 163 74'],
  orange: ['251 146 60', '249 115 22', '234 88 12'],
  rose: ['251 113 133', '244 63 94', '225 29 72'],
  amber: ['251 191 36', '245 158 11', '217 119 6'],
  slate: ['148 163 184', '100 116 139', '71 85 105'],
};

const VARS = ['--ui-primary', '--ui-primary-hover', '--ui-primary-active', '--ui-ring'] as const;

export function applyStorefrontBrandColor(color: string | undefined | null): () => void {
  const key = (color && color in STOREFRONT_BRAND_COLORS ? color : 'teal') as StorefrontBrandColor;
  if (key === 'teal') return () => undefined;
  const [base, hover, active] = STOREFRONT_BRAND_COLORS[key];
  const root = document.documentElement.style;
  const values = [base, hover, active, hover];
  VARS.forEach((v, i) => root.setProperty(v, values[i]));
  return () => VARS.forEach((v) => root.removeProperty(v));
}
