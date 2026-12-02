// Document colours for Docs and Slides (saved in the file; look the same in Word / PowerPoint).
// Richer than a single 16-swatch strip: neutrals, brand-ready hues, pastels, and shade ramps.

export const DOCUMENT_COLORS = [
  // Neutrals
  '#000000',
  '#1a1a1a',
  '#434343',
  '#666666',
  '#999999',
  '#b7b7b7',
  '#d9d9d9',
  '#ffffff',
  // Strong
  '#e03131',
  '#f08c00',
  '#f5c400',
  '#2f9e44',
  '#0c8599',
  '#1971c2',
  '#6741d9',
  '#c2255c',
  // Mid
  '#fa5252',
  '#ff922b',
  '#fcc419',
  '#51cf66',
  '#22b8cf',
  '#339af0',
  '#845ef7',
  '#f06595',
  // Soft / pastel
  '#ffe3e3',
  '#ffe8cc',
  '#fff3bf',
  '#d3f9d8',
  '#c5f6fa',
  '#d0ebff',
  '#e5dbff',
  '#ffdeeb',
  // Deep
  '#c92a2a',
  '#e8590c',
  '#f59f00',
  '#2b8a3e',
  '#0b7285',
  '#1864ab',
  '#5f3dc4',
  '#a61e4d',
];

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const h = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(h)) {
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(h)) {
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }
  return null;
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** Light → dark shades around a hex (dashboard ColorPickerField style). */
export function documentColorShades(hex: string): string[] {
  const rgb = hexToRgb(hex);
  if (!rgb) return [hex];
  const factors = [0.35, 0.55, 0.75, 1, 1.15, 1.35, 1.55];
  return factors.map((f) => {
    if (f <= 1) {
      return rgbToHex(rgb.r + (255 - rgb.r) * (1 - f), rgb.g + (255 - rgb.g) * (1 - f), rgb.b + (255 - rgb.b) * (1 - f));
    }
    const d = f - 1;
    return rgbToHex(rgb.r * (1 - d), rgb.g * (1 - d), rgb.b * (1 - d));
  });
}

export function normalizeDocumentHex(value?: string | null): string {
  const trimmed = String(value ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = [trimmed[1], trimmed[2], trimmed[3]];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return '#000000';
}
