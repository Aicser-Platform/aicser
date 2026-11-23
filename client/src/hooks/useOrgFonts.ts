'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { fetchApi } from '@/utils/api';

/** One of the organization's own fonts (Settings › Organization › Brand fonts). */
export interface OrgFont {
  id: string;
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  format: 'ttf' | 'otf' | 'woff' | 'woff2';
  size: number;
  url: string;
  embeddable: boolean;
}

export const ORG_FONTS_KEY = ['organization-fonts'] as const;

/** The organization's own fonts ([] in the community edition or before sign-in). */
export function useOrgFonts(): OrgFont[] {
  const { data } = useQuery({
    queryKey: ORG_FONTS_KEY,
    queryFn: async () => {
      try {
        return (await fetchApi<{ fonts?: OrgFont[] }>('organizations/me/fonts')).fonts ?? [];
      } catch {
        return [];
      }
    },
    staleTime: 10 * 60 * 1000,
  });
  return data ?? [];
}

const registered = new Set<string>();
let known: OrgFont[] = [];

/** The organization's fonts this page knows (for exports that embed them). */
export const orgFontSources = (): OrgFont[] => known;

/** Makes each font drawable by its family name, everywhere in the app (FontFace API; files load when used). */
export function registerOrgFonts(fonts: OrgFont[]): void {
  known = [...known.filter((k) => !fonts.some((f) => f.id === k.id)), ...fonts];
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  for (const f of fonts) {
    if (registered.has(f.id)) continue;
    registered.add(f.id);
    try {
      const face = new FontFace(f.family, `url(${f.url}) format('${f.format === 'ttf' ? 'truetype' : f.format === 'otf' ? 'opentype' : f.format}')`, {
        weight: String(f.weight),
        style: f.style,
        display: 'swap',
      });
      document.fonts.add(face);
    } catch {
      registered.delete(f.id);
    }
  }
}

/** Mounted once in the app's providers: the organization's fonts are available on every page. */
export function OrgFontsLoader(): null {
  const fonts = useOrgFonts();
  useEffect(() => registerOrgFonts(fonts), [fonts]);
  return null;
}
