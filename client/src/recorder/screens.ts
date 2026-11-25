/** Noticing a new screen while recording: small grey pictures compared, so only real changes count. */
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
  private kept: Uint8Array | null = null;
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
