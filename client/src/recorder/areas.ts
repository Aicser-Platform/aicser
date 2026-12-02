/** Choosing the part of the screen to record. All boxes are shares (0–1) of the whole picture. */
import type { Box } from './types';

export type Shape = 'whole' | 'free' | '16:9' | '9:16' | '1:1' | '4:3';
export const SHAPES: Shape[] = ['whole', 'free', '16:9', '4:3', '1:1', '9:16'];

/** The largest box of that shape that fits a picture of w × h, in its middle. */
export function shaped(shape: Shape, w: number, h: number): Box | null {
  if (shape === 'whole') return null;
  if (shape === 'free') return { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  const [a, b] = shape.split(':').map(Number);
  const ratio = a / b / (w / h); // as shares of the picture
  const box = ratio >= 1 ? { w: 1, h: 1 / ratio } : { w: ratio, h: 1 };
  return { ...box, x: (1 - box.w) / 2, y: (1 - box.h) / 2 };
}

/** Where a place of the whole picture is in its part; null outside it. */
export function inPart(p: { x: number; y: number }, part: Box | null): { x: number; y: number } | null {
  if (!part) return p;
  const x = (p.x - part.x) / part.w;
  const y = (p.y - part.y) / part.h;
  return x < 0 || y < 0 || x > 1 || y > 1 ? null : { x, y };
}

/** A box of the whole picture, as a box of its part (cut to it); null when nothing of it shows. */
export function boxInPart(b: Box | null, part: Box | null): Box | null {
  if (!b || !part) return b;
  const x0 = Math.max(0, (b.x - part.x) / part.w);
  const y0 = Math.max(0, (b.y - part.y) / part.h);
  const x1 = Math.min(1, (b.x + b.w - part.x) / part.w);
  const y1 = Math.min(1, (b.y + b.h - part.y) / part.h);
  if (x1 - x0 < 0.01 || y1 - y0 < 0.01) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Where controls fit outside the recorded part of this tab: above or below it; null when nowhere. */
export function besidePart(part: Box | null, height: number, need = 64): 'top' | 'bottom' | null {
  if (!part) return null;
  if (part.y * height >= need) return 'top';
  if ((1 - part.y - part.h) * height >= need) return 'bottom';
  return null;
}
