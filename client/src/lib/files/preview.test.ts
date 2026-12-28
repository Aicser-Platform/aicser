import { describe, expect, it } from 'vitest';
import {
  MAX_ROWS,
  delimiterOf,
  imageDataUrl,
  imageType,
  isPdf,
  parseDelimited,
  previewKind,
  readText,
  svgDataUrl,
  workbookSheets,
} from './preview';

const bytes = (...values: number[]) => new Uint8Array(values);

describe('previewKind', () => {
  it('knows images and PDFs by name, case aside', () => {
    expect(previewKind('Back online · 1080×1350@2x.png')).toBe('image');
    expect(previewKind('photo.JPEG')).toBe('image');
    expect(previewKind('proposal.pdf')).toBe('pdf');
    expect(previewKind('no-extension')).toBeNull();
  });
  it('knows Office files, tables, text, SVG, sound and video; programs are downloaded', () => {
    expect(previewKind('notes.docx')).toBe('docx');
    expect(previewKind('Q4.pptx')).toBe('pptx');
    expect(previewKind('budget.XLSX')).toBe('workbook');
    expect(previewKind('plan.ods')).toBe('workbook');
    expect(previewKind('sales.csv')).toBe('table');
    expect(previewKind('sales.tsv')).toBe('table');
    expect(previewKind('README.md')).toBe('text');
    expect(previewKind('config.json')).toBe('text');
    expect(previewKind('logo.svg')).toBe('svg');
    expect(previewKind('clip.mp4')).toBe('video');
    expect(previewKind('call.mp3')).toBe('audio');
    expect(previewKind('setup.exe')).toBeNull();
  });
});

describe('imageType', () => {
  it('reads the type from the bytes', () => {
    expect(imageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png');
    expect(imageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(imageType(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe('image/gif');
    expect(imageType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))).toBe('image/webp');
  });
  it('refuses anything else, whatever its name says', () => {
    expect(imageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(imageType(bytes())).toBeNull();
  });
});

describe('isPdf', () => {
  it('finds the PDF header near the start', () => {
    expect(isPdf(new TextEncoder().encode('%PDF-1.7\n'))).toBe(true);
    expect(isPdf(new TextEncoder().encode('\n\n%PDF-1.4'))).toBe(true);
    expect(isPdf(new TextEncoder().encode('PK\u0003\u0004'))).toBe(false);
  });
});

describe('imageDataUrl', () => {
  it('makes a data: URL of the given type', async () => {
    expect(await imageDataUrl(bytes(0xff, 0xd8, 0xff), 'image/jpeg')).toMatch(/^data:image\/jpeg;base64,/);
  });
});

describe('text and tables', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  it('reads text, pretty-prints JSON and refuses binary', () => {
    expect(readText(enc('\uFEFFhello'))?.text).toBe('hello');
    expect(readText(enc('{"a":1}'), 'json')?.text).toBe('{\n  "a": 1\n}');
    expect(readText(new Uint8Array([1, 0, 2]))).toBeNull();
  });
  it('splits CSV with quotes, commas and line breaks inside fields', () => {
    const { rows, cut } = parseDelimited('name,note\r\n"Lee, A","said ""hi""\nthen left"\nBo,ok', ',');
    expect(rows).toEqual([
      ['name', 'note'],
      ['Lee, A', 'said "hi"\nthen left'],
      ['Bo', 'ok'],
    ]);
    expect(cut).toBe(false);
  });
  it('stops at the row limit and says so', () => {
    const { rows, cut } = parseDelimited('x\n'.repeat(MAX_ROWS + 5), ',');
    expect(rows).toHaveLength(MAX_ROWS);
    expect(cut).toBe(true);
  });
  it('picks the delimiter', () => {
    expect(delimiterOf('a;b;c\n1;2;3', 'csv')).toBe(';');
    expect(delimiterOf('a,b\n1,2', 'csv')).toBe(',');
    expect(delimiterOf('a,b', 'tsv')).toBe('\t');
  });
  it('reads the sheets of a workbook as Rust gives them', () => {
    const sheets = workbookSheets('Sheet: Sales\nRegion,Total\nNorth,10\n\nSheet: Notes\n"a, b"\n');
    expect(sheets.map((s) => s.name)).toEqual(['Sales', 'Notes']);
    expect(sheets[0].rows).toEqual([
      ['Region', 'Total'],
      ['North', '10'],
    ]);
    expect(sheets[1].rows).toEqual([['a, b']]);
  });
  it('shows an SVG only as a picture, and only when it is one', () => {
    expect(svgDataUrl(enc('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>'))).toMatch(
      /^data:image\/svg\+xml;base64,/
    );
    expect(svgDataUrl(enc('<html><body>no</body></html>'))).toBeNull();
  });
});
