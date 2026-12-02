import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';

const LATO_WOFF = new Uint8Array(readFileSync(join(process.cwd(), 'node_modules/@fontsource/lato/files/lato-latin-400-normal.woff')));

function tables(sfnt: Uint8Array): Map<string, { offset: number; length: number }> {
  const v = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength);
  const out = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < v.getUint16(4); i++) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(...sfnt.subarray(at, at + 4));
    out.set(tag, { offset: v.getUint32(at + 8), length: v.getUint32(at + 12) });
  }
  return out;
}

function familyName(sfnt: Uint8Array): string {
  const t = tables(sfnt).get('name')!;
  const v = new DataView(sfnt.buffer, sfnt.byteOffset + t.offset);
  const count = v.getUint16(2);
  const strings = v.getUint16(4);
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    if (v.getUint16(r + 6) === 1 && v.getUint16(r) === 3) {
      const len = v.getUint16(r + 8);
      const off = t.offset + strings + v.getUint16(r + 10);
      const bytes = sfnt.subarray(off, off + len);
      let s = '';
      for (let j = 0; j < bytes.length; j += 2) s += String.fromCharCode((bytes[j] << 8) | bytes[j + 1]);
      return s;
    }
  }
  return '';
}

describe('fonts embedded in Word exports', () => {
  it('unpacks a bundled WOFF back to the TrueType it carries', async () => {
    const { woffToSfnt } = await import('./embedFonts');
    const ttf = await woffToSfnt(LATO_WOFF);
    expect(new DataView(ttf.buffer).getUint32(0)).toBe(0x00010000);
    const t = tables(ttf);
    for (const tag of ['cmap', 'glyf', 'head', 'hmtx', 'name']) expect(t.has(tag)).toBe(true);
    expect(familyName(ttf)).toBe('Lato');
    await expect(woffToSfnt(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow('not a WOFF file');
  });

  it('lists the fonts a document uses, with its header and footer fonts', async () => {
    const { fontsUsed } = await import('../docs/toDocx');
    const doc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi', marks: [{ type: 'textStyle', attrs: { fontFamily: "'Open Sans', 'Noto Sans Khmer Variable', sans-serif" } }] }] }],
    };
    expect(fontsUsed(doc as never, { headerFont: 'Lora' } as never).sort()).toEqual(['Lora', 'Open Sans']);
  });

  it("puts the organization's TrueType font inside the .docx", async () => {
    const { woffToSfnt } = await import('./embedFonts');
    const ttf = await woffToSfnt(LATO_WOFF);
    vi.resetModules();
    vi.doMock('@/hooks/useOrgFonts', () => ({
      orgFontSources: () => [{ id: '1', family: 'Acme Sans', weight: 400, style: 'normal', format: 'ttf', size: ttf.length, url: '/f/1', embeddable: true }],
    }));
    const fetchMock = vi.fn(async () => new Response(ttf.slice().buffer));
    vi.stubGlobal('fetch', fetchMock);
    const { documentToDocx } = await import('../docs/toDocx');
    const doc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Brand', marks: [{ type: 'textStyle', attrs: { fontFamily: 'Acme Sans' } }] }] }],
    };
    const bytes = await documentToDocx('T', doc as never, { size: 'a4', orientation: 'portrait', margins: 'normal' } as never);
    const zip = await JSZip.loadAsync(bytes);
    const fontTable = await zip.file('word/fontTable.xml')!.async('string');
    expect(fontTable).toContain('Acme Sans');
    expect(fontTable).toContain('w:embedRegular');
    expect(Object.keys(zip.files).some((n) => n.startsWith('word/fonts/'))).toBe(true);
    vi.unstubAllGlobals();
    vi.doUnmock('@/hooks/useOrgFonts');
  });
});
