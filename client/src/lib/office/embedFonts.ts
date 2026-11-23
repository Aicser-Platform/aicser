/**
 * Fonts embedded in exported Word files, so the people who open them see the document's fonts without installing
 * anything. Embedded are only the fonts a document uses that we can ship: the organization's own TrueType or
 * OpenType uploads, and the bundled open-licence fonts (OFL allows embedding) whose WOFF file this browser loaded
 * from styles/office-fonts.css — WOFF 1.0 is TrueType tables compressed with zlib, so it unpacks back to TrueType
 * here, with no library. Variable fonts ship only as WOFF2 and system fonts (Calibri…) aren't ours: those stay
 * named, as before. Word embeds one file per face; the subset taken is the one for the document's script.
 */

import { OFFICE_FONTS } from './fonts';
import { orgFontSources } from '@/hooks/useOrgFonts';

export interface EmbeddedFont {
  name: string;
  data: Uint8Array;
  bold?: Uint8Array;
}

/** WOFF 1.0 → the TrueType/OpenType file it packs (tables unpacked, 4-byte aligned, offsets rebuilt). */
export async function woffToSfnt(woff: Uint8Array): Promise<Uint8Array> {
  const view = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (view.getUint32(0) !== 0x774f4646) throw new Error('not a WOFF file'); // 'wOFF'
  const flavor = view.getUint32(4);
  const numTables = view.getUint16(12);
  const entries: { tag: number; checksum: number; data: Uint8Array }[] = [];
  for (let i = 0; i < numTables; i++) {
    const at = 44 + i * 20;
    const tag = view.getUint32(at);
    const offset = view.getUint32(at + 4);
    const compLength = view.getUint32(at + 8);
    const origLength = view.getUint32(at + 12);
    const checksum = view.getUint32(at + 16);
    const raw = woff.subarray(offset, offset + compLength);
    const data = compLength < origLength ? await inflate(raw) : raw;
    if (data.length !== origLength) throw new Error('a WOFF table did not unpack to its size');
    entries.push({ tag, checksum, data });
  }
  entries.sort((a, b) => a.tag - b.tag);
  const headerSize = 12 + 16 * numTables;
  const total = entries.reduce((n, e) => n + ((e.data.length + 3) & ~3), headerSize);
  const out = new Uint8Array(total);
  const o = new DataView(out.buffer);
  let pow = 1;
  let log = 0;
  while (pow * 2 <= numTables) {
    pow *= 2;
    log++;
  }
  o.setUint32(0, flavor);
  o.setUint16(4, numTables);
  o.setUint16(6, pow * 16);
  o.setUint16(8, log);
  o.setUint16(10, numTables * 16 - pow * 16);
  let offset = headerSize;
  entries.forEach((e, i) => {
    const rec = 12 + i * 16;
    o.setUint32(rec, e.tag);
    o.setUint32(rec + 4, e.checksum);
    o.setUint32(rec + 8, offset);
    o.setUint32(rec + 12, e.data.length);
    out.set(e.data, offset);
    offset += (e.data.length + 3) & ~3;
  });
  return out;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate'); // zlib-wrapped, as WOFF stores its tables
  const writer = ds.writable.getWriter();
  void writer.write(data as unknown as BufferSource);
  void writer.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

/** The bundled WOFF this page declared for a face (from the @font-face rules), for the script asked. */
export function bundledWoffUrl(family: string, weight: number, khmer: boolean): string | null {
  if (typeof document === 'undefined') return null;
  const want = family.toLowerCase();
  let fallback: string | null = null;
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // another origin's stylesheet
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const s = rule.style;
      if (s.getPropertyValue('font-family').replace(/['"]/g, '').trim().toLowerCase() !== want) continue;
      if (String(s.getPropertyValue('font-weight') || '400').trim() !== String(weight)) continue;
      if ((s.getPropertyValue('font-style') || 'normal').trim() !== 'normal') continue;
      const woff = /url\(["']?([^"')]+\.woff)["']?\)/.exec(s.getPropertyValue('src'))?.[1];
      if (!woff) continue;
      const range = s.getPropertyValue('unicode-range');
      const isKhmer = /U\+17[89A-F]/i.test(range);
      const isLatin = !range || /U\+0000-00FF/i.test(range);
      if (khmer ? isKhmer : isLatin) return woff;
      fallback = fallback ?? (isLatin ? woff : null);
    }
  }
  return fallback;
}

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

async function face(family: string, weight: number, khmer: boolean): Promise<Uint8Array | null> {
  const own = orgFontSources().find(
    (f) => f.family.toLowerCase() === family.toLowerCase() && f.weight === weight && f.style === 'normal',
  );
  if (own) {
    if (own.format !== 'ttf' && own.format !== 'otf') return null; // WOFF/WOFF2 uploads draw on screen only
    return fetchBytes(own.url);
  }
  const bundled = OFFICE_FONTS.find((f) => f.name.toLowerCase() === family.toLowerCase());
  if (!bundled?.bundled) return null;
  const url = bundledWoffUrl(family, weight, khmer);
  const woff = url ? await fetchBytes(url) : null;
  if (!woff) return null;
  try {
    return await woffToSfnt(woff);
  } catch {
    return null;
  }
}

/** The fonts to embed for a document that uses `names` (regular and bold faces), skipping any we can't ship. */
export async function fontsToEmbed(names: string[], khmer: boolean): Promise<EmbeddedFont[]> {
  const out: EmbeddedFont[] = [];
  for (const name of Array.from(new Set(names.filter(Boolean)))) {
    const regular = await face(name, 400, khmer);
    if (!regular) continue;
    const bold = await face(name, 700, khmer);
    out.push({ name, data: regular, ...(bold ? { bold } : {}) });
  }
  return out;
}
