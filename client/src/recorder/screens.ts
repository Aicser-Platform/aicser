/** Noticing a new screen while recording: small grey pictures compared, so only real changes count. */
import type { Box } from './types';

export const SMALL_W = 48;
export const SMALL_H = 27;

export function grey(rgba: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < out.length; i += 1) out[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
  return out;
}

/** Share of the picture that looks different, 0–1. */
export function difference(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return 1;
  let changed = 0;
  for (let i = 0; i < a.length; i += 1) if (Math.abs(a[i] - b[i]) > 18) changed += 1;
  return changed / a.length;
}

/**
 * Says when a screen is worth a picture: it changed a lot from the last one kept, and has settled (two looks in a row
 * the same), so a menu opening or a page half drawn isn't kept.
 */
export class ScreenWatcher {
  kept: Uint8Array | null = null;
  private last: Uint8Array | null = null;

  look(now: Uint8Array): boolean {
    const settled = this.last !== null && difference(this.last, now) < 0.02;
    this.last = now;
    if (!settled) return false;
    if (this.kept && difference(this.kept, now) < 0.18) return false;
    this.kept = now;
    return true;
  }

  /** A click kept this screen already. */
  seen(now: Uint8Array): void {
    this.kept = now;
  }
}

/**
 * Where the picture changed, as a box with some room around it. Null when it is most of the screen (show it all), or
 * next to nothing.
 */
export function changedBox(a: Uint8Array, b: Uint8Array): Box | null {
  if (a.length !== b.length) return null;
  let x0 = SMALL_W;
  let y0 = SMALL_H;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs(a[i] - b[i]) <= 18) continue;
    const x = i % SMALL_W;
    const y = Math.floor(i / SMALL_W);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (x1 < 0) return null;
  return roomy({ x: x0 / SMALL_W, y: y0 / SMALL_H, w: (x1 - x0 + 1) / SMALL_W, h: (y1 - y0 + 1) / SMALL_H });
}

/** A box with room around it and never tiny; null when it would be most of the picture anyway. */
export function roomy(b: Box, pad = 0.03, least = 0.3): Box | null {
  const w = Math.min(1, Math.max(least, b.w + pad * 2));
  const h = Math.min(1, Math.max(least, b.h + pad * 2));
  if (w * h > 0.75) return null;
  return {
    w,
    h,
    x: Math.min(1 - w, Math.max(0, b.x + b.w / 2 - w / 2)),
    y: Math.min(1 - h, Math.max(0, b.y + b.h / 2 - h / 2)),
  };
}
