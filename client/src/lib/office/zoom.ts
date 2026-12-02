export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;
export const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** A zoom level within 50–200%, in 5% steps (floating sums like 1.1 + 0.1 stay exact). */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * 20) / 20));
}

/** The zoom that fits a page of `pageWidthPx` in `available` px (with `gutter` px each side), never above 100%.
 * Below ZOOM_MIN on purpose: on a phone an A4 page needs about 45%. */
export function fitZoom(available: number, pageWidthPx: number, gutter = 12): number {
  if (!(available > 0) || !(pageWidthPx > 0)) return 1;
  return Math.min(1, Math.max(0.25, Math.floor(((available - gutter * 2) / pageWidthPx) * 100) / 100));
}
