/** Backgrounds for the video and the camera. */
import type { Paint } from './types';

export const PAINTS: Record<string, Paint> = {
  white: ['#ffffff'],
  slate: ['#1f2937'],
  sky: ['#38bdf8', '#2563eb'],
  teal: ['#2dd4bf', '#0f766e'],
  sunset: ['#fb923c', '#db2777'],
  violet: ['#a78bfa', '#4338ca'],
  mint: ['#bbf7d0', '#67e8f9'],
  sand: ['#fef3c7', '#fda4af'],
};

export const paintOf = (name: string): Paint | null => PAINTS[name] ?? null;
export const cssOf = (p: Paint): string => (p.length === 1 ? p[0] : `linear-gradient(135deg, ${p[0]}, ${p[1]})`);
