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

/**
 * Accent text ("ink") per brand: a darker shade that keeps >= 4.5:1 on white and on the 10% brand tint, and a lighter
 * one for dark surfaces. Read by ACCENT_TEXT in the storefront as --sf-ink / --sf-ink-dark.
 */
export const STOREFRONT_BRAND_INK: Record<StorefrontBrandColor, [string, string]> = {
  teal: ['15 118 110', '45 212 191'],
  blue: ['29 78 216', '96 165 250'],
  violet: ['109 40 217', '167 139 250'],
  green: ['21 128 61', '74 222 128'],
  orange: ['194 65 12', '251 146 60'],
  rose: ['190 18 60', '251 113 133'],
  amber: ['180 83 9', '251 191 36'],
  slate: ['51 65 85', '148 163 184'],
};

const VARS = ['--ui-primary', '--ui-primary-hover', '--ui-primary-active', '--ui-ring', '--ui-primary-foreground'] as const;
const INK_VARS = ['--sf-ink', '--sf-ink-dark'] as const;

export function storefrontBrandKey(color: string | undefined | null): StorefrontBrandColor {
  return (color && color in STOREFRONT_BRAND_COLORS ? color : 'teal') as StorefrontBrandColor;
}

/** Puts the shop's colour on the page (and on Radix portals, hence the root element); returns the undo. */
export function applyStorefrontBrandColor(color: string | undefined | null): () => void {
  const key = storefrontBrandKey(color);
  const root = document.documentElement.style;
  const [ink, inkDark] = STOREFRONT_BRAND_INK[key];
  root.setProperty(INK_VARS[0], ink);
  root.setProperty(INK_VARS[1], inkDark);
  // Buttons and the chosen size use the deep shade with white text (>= 4.5:1). The light shades read as switched off.
  const darker = ink.split(' ').map((c) => Math.round(Number(c) * 0.82)).join(' ');
  const values = [ink, darker, darker, ink, '255 255 255'];
  VARS.forEach((v, i) => root.setProperty(v, values[i]));
  return () => [...VARS, ...INK_VARS].forEach((v) => root.removeProperty(v));
}
