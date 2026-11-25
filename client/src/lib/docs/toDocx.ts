import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  DeletedTextRun,
  ImageRun,
  InsertedTextRun,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Tab,
  Table,
  TableCell,
  TableRow,
  TableOfContents,
  TabStopType,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from 'docx';
import { suggestionBy } from './suggest';
import type { JSONContent } from '@tiptap/react';
import { KHMER_DEFAULT, KHMER_LANG, OFFICE_FONTS, hasKhmer, khmerFace, wordFonts } from '@/lib/office/fonts';
import { fontsToEmbed } from '@/lib/office/embedFonts';
import { isDataImage, isSafeLink } from './extensions';
import { pageDimensions, pageMarginsMm, type PageSetup } from './model';
import { pageBands, SLOTS, type Band } from './pageElements';
import { texToMath } from '@/lib/office/omml';

// Docs document (TipTap JSON) → Word .docx, written in the browser with `docx`. Everything the editor makes maps
// to Word: headings, fonts, sizes, colours, highlight, alignment, lists, checklists, tables, images, links, quotes,
// code and page setup.

const TWIPS_PER_MM = 1440 / 25.4;
const PX_PER_MM = 96 / 25.4;
const ORDERED = 'aicser-ordered';

type Mark = NonNullable<JSONContent['marks']>[number];
type Block = Paragraph | Table | TableOfContents;

interface Context {
  /** Usable width for images and tables, in px. */
  contentWidthPx: number;
  /** Ordered lists each restart numbering: one numbering instance per list. */
  nextList: number;
  /** Word numbers its tracked changes. */
  changes?: number;
}

/** `#abc`, `#aabbcc` or `rgb(r, g, b)` → `AABBCC` (Word colours); anything else is dropped. */
export function hexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  if (short) return `${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  const long = /^#([0-9a-f]{6})$/i.exec(v);
  if (long?.[1]) return long[1].toUpperCase();
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(v);
  if (rgb) {
    return [rgb[1], rgb[2], rgb[3]]
      .map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }
  return undefined;
}

/** CSS font size (`12pt`, `16px`) → Word half-points. */
export function halfPoints(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const m = /^(\d+(?:\.\d+)?)(pt|px)$/.exec(value.trim());
  if (!m) return undefined;
  const pt = m[2] === 'px' ? Number(m[1]) * 0.75 : Number(m[1]);
  return Math.round(pt * 2);
}

/** Word's font name for a CSS font-family: a known font's name (the editor stores its stack), else the first font. */
export function fontName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/"/g, "'");
  const known = OFFICE_FONTS.find((f) => f.stack === normalized);
  if (known) return known.name;
  const first = value
    .split(',')[0]
    ?.trim()
    .replace(/^['"]|['"]$/g, '');
  return first || undefined;
}

/** Pixel size of a PNG, JPEG or GIF from its header (null when unknown). */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1] ?? 0;
      const length = view.getUint16(i + 2);
      // SOF0–SOF15 (except DHT/JPG/DAC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) };
      }
      i += 2 + length;
    }
  }
  return null;
}

function dataUrlBytes(src: string): { type: 'png' | 'jpg' | 'gif' | 'webp'; bytes: Uint8Array } {
  const [head = '', data = ''] = src.split(',', 2);
  const mime = /^data:image\/(png|jpeg|gif|webp)/.exec(head)?.[1] ?? 'png';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { type: mime === 'jpeg' ? 'jpg' : (mime as 'png' | 'gif' | 'webp'), bytes };
}

/** Word has no WebP: draw it to a PNG (browser only; null when that isn't possible). */
async function webpToPng(src: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

function runOptions(text: string, marks: Mark[] = []): IRunOptions {
  const opts: { -readonly [K in keyof IRunOptions]: IRunOptions[K] } = { text };
  for (const mark of marks) {
    const a = (mark.attrs ?? {}) as Record<string, unknown>;
    switch (mark.type) {
      case 'bold':
        opts.bold = true;
        break;
      case 'italic':
        opts.italics = true;
        break;
      case 'underline':
        opts.underline = {};
        break;
      case 'strike':
        opts.strike = true;
        break;
      case 'subscript':
        opts.subScript = true;
        break;
      case 'superscript':
        opts.superScript = true;
        break;
      case 'code':
        opts.font = 'Courier New';
        break;
      case 'highlight': {
        const fill = hexColor(a.color) ?? 'FFF3BF';
        opts.shading = { type: ShadingType.CLEAR, fill, color: 'auto' };
        break;
      }
      case 'link':
        opts.style = 'Hyperlink';
        break;
      case 'textStyle': {
        const color = hexColor(a.color);
        if (color) opts.color = color;
        const size = halfPoints(a.fontSize);
        if (size) opts.size = size;
        const font = fontName(a.fontFamily);
        if (font) opts.font = wordFonts(font);
        const fill = hexColor(a.backgroundColor);
        if (fill) opts.shading = { type: ShadingType.CLEAR, fill, color: 'auto' };
        break;
      }
    }
  }
  return opts;
}

/** Inline content of a paragraph or heading. */
async function inline(nodes: JSONContent[] = [], ctx: Context, base: Mark[] = []): Promise<ParagraphChild[]> {
  const out: ParagraphChild[] = [];
  for (const node of nodes) {
    if (node.type === 'text' && node.text) {
      const marks = [...base, ...(node.marks ?? [])];
      const link = marks.find((m) => m.type === 'link');
      const href = typeof link?.attrs?.href === 'string' ? link.attrs.href : '';
      const added = marks.find((m) => m.type === 'insertion');
      const taken = marks.find((m) => m.type === 'deletion');
      if (added || taken) {
        // Word's own tracked changes: who and when travel with them.
        const by = suggestionBy((added ?? taken)!.attrs?.id);
        const change = { ...runOptions(node.text, marks), id: (ctx.changes = (ctx.changes ?? 0) + 1), author: by.name || 'Aicser', date: new Date(by.at || Date.now()).toISOString() };
        out.push(added ? new InsertedTextRun(change) : new DeletedTextRun(change as ConstructorParameters<typeof DeletedTextRun>[0]));
        continue;
      }
      const run = new TextRun(runOptions(node.text, marks));
      // Links to other pages of the app become full addresses (Word opens them in the browser).
      const target = href.startsWith('/') && typeof window !== 'undefined' ? `${window.location.origin}${href}` : href;
      out.push(href && isSafeLink(href) ? new ExternalHyperlink({ link: target, children: [run] }) : run);
    } else if (node.type === 'hardBreak') {
      out.push(new TextRun({ text: '', break: 1 }));
    } else if (node.type === 'image') {
      const image = await imageRun(node, ctx);
      if (image) out.push(image);
    } else if (node.type === 'math') {
      const latex = String(node.attrs?.latex ?? '');
      const math = texToMath(latex);
      out.push(math ?? new TextRun({ text: node.attrs?.display === true ? `$$${latex}$$` : `$${latex}$`, italics: true, font: 'Cambria Math' }));
    }
  }
  return out;
}

async function imageRun(node: JSONContent, ctx: Context): Promise<ImageRun | null> {
  let src = node.attrs?.src as unknown;
  if (!isDataImage(src)) return null;
  if (src.startsWith('data:image/webp')) {
    const png = await webpToPng(src);
    if (!png) return null;
    src = png;
  }
  const { type, bytes } = dataUrlBytes(src as string);
  if (type === 'webp') return null;
  const natural = imageSize(bytes) ?? { width: 400, height: 300 };
  let width = Number(node.attrs?.width) || natural.width;
  let height = Number(node.attrs?.height) || (natural.height * width) / natural.width;
  if (width > ctx.contentWidthPx) {
    height = (height * ctx.contentWidthPx) / width;
    width = ctx.contentWidthPx;
  }
  return new ImageRun({
    type,
    data: bytes,
    transformation: { width: Math.round(width), height: Math.round(height) },
    altText: { name: String(node.attrs?.alt ?? 'Image'), description: String(node.attrs?.alt ?? ''), title: '' },
  });
}

const ALIGN: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
};

const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

type ParagraphExtras = { -readonly [K in keyof IParagraphOptions]?: IParagraphOptions[K] };

async function paragraph(node: JSONContent, ctx: Context, extras: ParagraphExtras = {}): Promise<Paragraph> {
  const align = ALIGN[String(node.attrs?.textAlign ?? '')];
  const options: ParagraphExtras = { ...extras, children: await inline(node.content, ctx) };
  if (align) options.alignment = align;
  const lines = Number(node.attrs?.lineSpacing);
  if (lines >= 1 && lines < 4) options.spacing = { ...(options.spacing ?? {}), line: Math.round(lines * 240) };
  if (node.type === 'heading') {
    const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
    options.heading = HEADINGS[level - 1];
  } else if (node.attrs?.blockStyle === 'title') {
    options.heading = HeadingLevel.TITLE;
  } else if (node.attrs?.blockStyle === 'subtitle') {
    options.style = 'Subtitle';
  }
  return new Paragraph(options as IParagraphOptions);
}

interface ListState {
  kind: 'bullet' | 'ordered' | 'task';
  level: number;
  instance: number;
}

async function blocks(nodes: JSONContent[] = [], ctx: Context, list?: ListState, quote = false): Promise<Block[]> {
  const out: Block[] = [];
  const quoteExtras: ParagraphExtras = quote
    ? {
        indent: { left: 567 },
        border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'BBBBBB', space: 8 } },
      }
    : {};
  for (const node of nodes) {
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        out.push(await paragraph(node, ctx, quoteExtras));
        break;
      case 'bulletList':
      case 'orderedList':
      case 'taskList': {
        const kind = node.type === 'bulletList' ? 'bullet' : node.type === 'orderedList' ? 'ordered' : 'task';
        const level = list ? Math.min(8, list.level + 1) : 0;
        const instance = kind === 'ordered' ? ctx.nextList++ : 0;
        for (const item of node.content ?? []) {
          out.push(...(await listItem(item, ctx, { kind, level, instance })));
        }
        break;
      }
      case 'blockquote':
        out.push(...(await blocks(node.content, ctx, list, true)));
        break;
      case 'callout': {
        const emoji = String(node.attrs?.emoji ?? '💡');
        const tone = String(node.attrs?.tone ?? 'info');
        const fill = tone === 'success' ? 'E7F6EC' : tone === 'warning' ? 'FFF4D6' : tone === 'danger' ? 'FDE8E8' : 'E8F1FB';
        out.push(
          new Paragraph({
            shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
            children: [new TextRun({ text: emoji })],
          })
        );
        out.push(...(await blocks(node.content, ctx, list)));
        break;
      }
      case 'toggle':
        out.push(...(await blocks(node.content, ctx, list)));
        break;
      case 'columns':
        out.push(await columnsTable(node, ctx));
        out.push(new Paragraph({ children: [] }));
        break;
      case 'column':
        out.push(...(await blocks(node.content, ctx, list)));
        break;
      case 'codeBlock': {
        const text = (node.content ?? []).map((t) => t.text ?? '').join('');
        for (const line of text.split('\n')) {
          out.push(
            new Paragraph({
              children: [new TextRun({ text: line, font: 'Courier New', size: 20 })],
              shading: { type: ShadingType.CLEAR, fill: 'F3F4F6', color: 'auto' },
              spacing: { after: 0 },
            })
          );
        }
        break;
      }
      case 'horizontalRule':
        out.push(
          new Paragraph({
            children: [],
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'BBBBBB', space: 1 } },
          })
        );
        break;
      case 'pageBreak':
        out.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      case 'tableOfContents':
        // Word's own TOC field (filled in when the file opens: updateFields below).
        out.push(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: `1-${Number(node.attrs?.maxLevel) || 3}` }));
        break;
      case 'image': {
        const image = await imageRun(node, ctx);
        const align = ALIGN[String(node.attrs?.align ?? '')];
        if (image) out.push(new Paragraph({ children: [image], ...(align ? { alignment: align } : {}) }));
        break;
      }
      case 'table':
        out.push(await table(node, ctx));
        // Word needs a paragraph between two tables (and after a table at the end of a cell).
        out.push(new Paragraph({ children: [] }));
        break;
    }
  }
  return out;
}

async function columnsTable(node: JSONContent, ctx: Context): Promise<Table> {
  const cells: TableCell[] = [];
  for (const column of (node.content ?? []).slice(0, 2)) {
    const content = (await blocks(column.type === 'column' ? column.content : [column], ctx)).filter(
      (block): block is Paragraph | Table => block instanceof Paragraph || block instanceof Table
    );
    cells.push(
      new TableCell({
        width: { size: 50, type: WidthType.PERCENTAGE },
        children: content.length ? content : [new Paragraph({ children: [] })],
      })
    );
  }
  while (cells.length < 2) {
    cells.push(new TableCell({ width: { size: 50, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }));
  }
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [new TableRow({ children: cells })],
  });
}

async function listItem(item: JSONContent, ctx: Context, state: ListState): Promise<Block[]> {
  const out: Block[] = [];
  let first = true;
  for (const child of item.content ?? []) {
    if (child.type === 'paragraph' && first) {
      first = false;
      if (state.kind === 'bullet') {
        out.push(await paragraph(child, ctx, { bullet: { level: state.level } }));
      } else if (state.kind === 'ordered') {
        out.push(
          await paragraph(child, ctx, {
            numbering: { reference: ORDERED, level: state.level, instance: state.instance },
          })
        );
      } else {
        const box = item.attrs?.checked ? '☑ ' : '☐ ';
        const p = await paragraph({ ...child, content: [{ type: 'text', text: box }, ...(child.content ?? [])] }, ctx, {
          indent: { left: 360 * (state.level + 1) },
        });
        out.push(p);
      }
    } else {
      out.push(...(await blocks([child], ctx, state)));
    }
  }
  return out;
}

async function table(node: JSONContent, ctx: Context): Promise<Table> {
  const rows: TableRow[] = [];
  for (const row of node.content ?? []) {
    const cells: TableCell[] = [];
    for (const cell of row.content ?? []) {
      const header = cell.type === 'tableHeader';
      const content = await blocks(cell.content, { ...ctx, contentWidthPx: ctx.contentWidthPx / 2 });
      const colwidth = Array.isArray(cell.attrs?.colwidth) ? (cell.attrs.colwidth as unknown[]) : [];
      const widthPx = colwidth.reduce<number>((sum, w) => sum + (Number(w) || 0), 0);
      cells.push(
        new TableCell({
          // A table of contents only belongs at the top level of the document, never inside a cell.
          children: content.length ? (content.filter((b) => !(b instanceof TableOfContents)) as (Paragraph | Table)[]) : [new Paragraph({ children: [] })],
          columnSpan: Number(cell.attrs?.colspan) || 1,
          rowSpan: Number(cell.attrs?.rowspan) || 1,
          ...(widthPx ? { width: { size: Math.round(widthPx * 15), type: WidthType.DXA } } : {}),
          ...(hexColor(cell.attrs?.background)
            ? { shading: { type: ShadingType.CLEAR, fill: hexColor(cell.attrs?.background), color: 'auto' } }
            : header
              ? { shading: { type: ShadingType.CLEAR, fill: 'F1F3F5', color: 'auto' } }
              : {}),
        })
      );
    }
    rows.push(new TableRow({ children: cells, tableHeader: row.content?.[0]?.type === 'tableHeader' }));
  }
  return new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } });
}

/**
 * A header or footer line: left, centre and right slots on one paragraph with a centre and a right tab stop (as
 * Word's own header style). Page numbers are Word fields, so Word counts the pages itself.
 */
async function bandImage(src: string): Promise<ImageRun | null> {
  let data = src;
  if (data.startsWith('data:image/webp')) {
    const png = await webpToPng(data);
    if (!png) return null;
    data = png;
  }
  const { type, bytes } = dataUrlBytes(data);
  if (type === 'webp') return null;
  const natural = imageSize(bytes) ?? { width: 64, height: 32 };
  const height = 28;
  const width = Math.max(16, Math.min(120, Math.round((natural.width * height) / Math.max(natural.height, 1))));
  return new ImageRun({
    type,
    data: bytes,
    transformation: { width, height },
    altText: { name: 'Page image', description: '', title: '' },
  });
}

async function bandParagraph(
  band: Band,
  widthTwips: number,
  look?: { font?: string; sizePt?: number }
): Promise<Paragraph> {
  const children: ParagraphChild[] = [];
  const run = { size: Math.round((look?.sizePt ?? 10) * 2), color: '595959', ...(look?.font ? { font: wordFonts(look.font) } : {}) };
  for (let i = 0; i < SLOTS.length; i++) {
    const slot = SLOTS[i]!;
    if (i > 0) children.push(new TextRun({ ...run, children: [new Tab()] }));
    let seen = 0;
    for (const item of band[slot]) {
      if (seen > 0) children.push(new TextRun({ ...run, text: '   ' }));
      seen += 1;
      if (item.kind === 'text') {
        item.text.split('\n').forEach((line, k) => {
          if (k > 0) children.push(new TextRun({ break: 1 }));
          if (line) children.push(new TextRun({ ...run, text: line }));
        });
      }
      else if (item.kind === 'image') {
        const image = await bandImage(item.src);
        if (image) children.push(image);
      } else if (item.style === 'pageOf')
        children.push(new TextRun({ ...run, children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES] }));
      else children.push(new TextRun({ ...run, children: [PageNumber.CURRENT] }));
    }
  }
  return new Paragraph({
    children,
    tabStops: [
      { type: TabStopType.CENTER, position: Math.round(widthTwips / 2) },
      { type: TabStopType.RIGHT, position: widthTwips },
    ],
  });
}

/** The section's headers and footers for the page setup (an empty first page one for "different first page"). */
async function pageElements(page: PageSetup, widthTwips: number) {
  const { header, footer } = pageBands(page);
  const blank = () => [new Paragraph({ children: [] })];
  const first = page.differentFirstPage === true;
  return {
    titlePage: first && (header !== null || footer !== null),
    headers: header
      ? {
          default: new Header({ children: [await bandParagraph(header, widthTwips, { font: page.headerFont, sizePt: page.headerSize })] }),
          ...(first ? { first: new Header({ children: blank() }) } : {}),
        }
      : undefined,
    footers: footer
      ? {
          default: new Footer({ children: [await bandParagraph(footer, widthTwips, { font: page.footerFont, sizePt: page.footerSize })] }),
          ...(first ? { first: new Footer({ children: blank() }) } : {}),
        }
      : undefined,
  };
}

const ORDERED_FORMATS = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN];

/** Font names a document uses: its text styles, plus its header and footer fonts. */
export function fontsUsed(content: JSONContent, page: PageSetup): string[] {
  const names = new Set<string>();
  const walk = (node: JSONContent | undefined) => {
    if (!node) return;
    for (const mark of node.marks ?? []) {
      const name = fontName((mark.attrs as Record<string, unknown> | undefined)?.fontFamily);
      if (name) names.add(name);
    }
    (node.content ?? []).forEach(walk);
  };
  walk(content);
  for (const extra of [page.headerFont, page.footerFont]) if (extra) names.add(extra);
  return Array.from(names);
}

/** A document as .docx bytes. */
export async function documentToDocx(title: string, content: JSONContent, page: PageSetup): Promise<Uint8Array> {
  const { widthMm, heightMm } = pageDimensions(page);
  const sides = pageMarginsMm(page);
  const gutter = page.gutter ?? 0;
  const contentMm = Math.max(20, widthMm - sides.left - sides.right - gutter);
  const ctx: Context = { contentWidthPx: contentMm * PX_PER_MM, nextList: 1 };
  const children = await blocks(content.content, ctx);
  const elements = await pageElements(page, Math.round(contentMm * TWIPS_PER_MM));
  const hasToc = JSON.stringify(content).includes('"tableOfContents"');
  // The fonts it uses go inside the file where we can ship them, so it opens the same on any computer.
  let embedded: Awaited<ReturnType<typeof fontsToEmbed>> = [];
  try {
    const used = fontsUsed(content, page);
    const khmer = hasKhmer(JSON.stringify(content));
    embedded = await fontsToEmbed(khmer ? [...used, ...used.map(khmerFace), KHMER_DEFAULT] : used, khmer);
  } catch {
    embedded = [];
  }
  const doc = new Document({
    ...(embedded.length
      ? { fonts: embedded.map((f) => ({ name: f.name, data: f.data as unknown as Buffer, ...(f.bold ? { bold: f.bold as unknown as Buffer } : {}) })) }
      : {}),
    title,
    creator: 'Aicser',
    // A table of contents is a field: Word fills it in when the file opens.
    ...(hasToc ? { features: { updateFields: true } } : {}),
    // Khmer text gets a Khmer face and language (Word otherwise substitutes a font and can't break Khmer lines).
    styles: { default: { document: { run: { font: wordFonts('Calibri'), size: 22, language: { value: 'en-US', bidirectional: KHMER_LANG } } } } },
    numbering: {
      config: [
        {
          reference: ORDERED,
          levels: Array.from({ length: 9 }, (_, level) => ({
            level,
            format: ORDERED_FORMATS[level % 3] ?? LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            // docx swaps width and height itself for landscape: always pass the portrait size.
            size: {
              width: Math.round(Math.min(widthMm, heightMm) * TWIPS_PER_MM),
              height: Math.round(Math.max(widthMm, heightMm) * TWIPS_PER_MM),
              orientation: page.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            // Header and footer sit in the middle of the top and bottom margins, as in the editor.
            margin: {
              top: Math.round(sides.top * TWIPS_PER_MM),
              right: Math.round(sides.right * TWIPS_PER_MM),
              bottom: Math.round(sides.bottom * TWIPS_PER_MM),
              left: Math.round(sides.left * TWIPS_PER_MM),
              header: Math.round((page.headerFromEdge ?? sides.top / 2) * TWIPS_PER_MM),
              footer: Math.round((page.footerFromEdge ?? sides.bottom / 2) * TWIPS_PER_MM),
              gutter: Math.round(gutter * TWIPS_PER_MM),
            },
          },
          titlePage: elements.titlePage,
        },
        headers: elements.headers,
        footers: elements.footers,
        children: children.length ? children : [new Paragraph({ children: [] })],
      },
    ],
  });
  return Packer.pack(doc, 'uint8array');
}
