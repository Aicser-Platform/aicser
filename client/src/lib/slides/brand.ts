import { fetchApi } from '@/utils/api';
import { BrandThemeSchema, type BrandTheme } from './model';

type BrandConfig = {
  primary?: string;
  accent?: string;
  light_bg?: string;
  font_family?: string;
  font_family_heading?: string;
  logo_url?: string;
  org_name?: string;
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const pick = (v: unknown, fallback: string) => (typeof v === 'string' && HEX.test(v) ? v : fallback);

/** A logo as a data: image (kept in the file so it shows offline and in .pptx); null if it can't be read. */
async function logoData(url: string | undefined): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:image/')) return url.length <= 400_000 ? url : null;
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!/^image\/(png|jpeg|gif|webp)$/.test(blob.type) || blob.size > 290_000) return null;
    return await new Promise<string | null>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(typeof r.result === 'string' ? r.result : null);
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** The organization's look (Settings › Branding) as a slide theme. */
export function brandTheme(cfg: BrandConfig, logo: string | null): BrandTheme {
  const primary = pick(cfg.primary, '#1971c2');
  return BrandThemeSchema.parse({
    name: cfg.org_name ? `${cfg.org_name}`.slice(0, 80) : 'Your brand',
    background: pick(cfg.light_bg, '#ffffff'),
    title: primary,
    text: '#1f2937',
    accent: pick(cfg.accent, primary),
    headingFont: (cfg.font_family_heading || cfg.font_family || 'Calibri').slice(0, 80),
    bodyFont: (cfg.font_family || 'Calibri').slice(0, 80),
    logo,
  });
}

export async function loadBrandTheme(): Promise<BrandTheme> {
  const res = await fetchApi<{ brand?: BrandConfig }>('api/users/settings/brand');
  const cfg = res.brand ?? {};
  return brandTheme(cfg, await logoData(cfg.logo_url));
}
