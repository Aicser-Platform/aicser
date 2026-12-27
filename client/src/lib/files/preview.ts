/**
 * What the Drive can show of an upload itself: pictures, PDF, text, tables, Word, PowerPoint, sound and video.
 * Anything else is downloaded. Same rules as the desktop's `src/lib/files/preview.ts` (aicser-desktop).
 */
export type PreviewKind = 'image' | 'svg' | 'pdf' | 'text' | 'table' | 'docx' | 'pptx' | 'workbook' | 'video' | 'audio' | null;

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

const TEXT = new Set([
  'txt',
  'md',
  'markdown',
  'log',
  'json',
  'jsonl',
  'xml',
  'yml',
  'yaml',
  'toml',
  'ini',
  'sql',
  'py',
  'r',
  'js',
  'ts',
  'tsx',
  'jsx',
  'css',
  'html',
  'htm',
  'sh',
  'ipynb',
  'mmd',
  'drawio',
  'srt',
  'vtt',
  'ics',
  'vcf',
  'env.example',
]);
const KINDS: Record<string, Exclude<PreviewKind, null>> = {
  pdf: 'pdf',
  svg: 'svg',
  csv: 'table',
  tsv: 'table',
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'workbook',
  xlsm: 'workbook',
  xls: 'workbook',
  ods: 'workbook',
  mp4: 'video',
  webm: 'video',
  mov: 'video',
  m4v: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  ogg: 'audio',
  aac: 'audio',
  flac: 'audio',
};

export const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** By the file's name (attachments carry no type); the bytes are checked again before showing. */
export function previewKind(name: string): PreviewKind {
  const ext = extension(name);
  if (ext in IMAGE_TYPES) return 'image';
  return KINDS[ext] ?? (TEXT.has(ext) ? 'text' : null);
}

/** Text shown as it is, up to this many characters (a log or a dump can be huge). */
export const MAX_TEXT = 1_000_000;
/** Rows and columns of a table shown. */
export const MAX_ROWS = 1000;
export const MAX_COLUMNS = 60;

/**
 * The text of a file: UTF-8 (a byte-order mark dropped), cut at `MAX_TEXT`. Null when it is clearly not text
 * (NUL bytes near the start), so a binary file isn't shown as noise.
 */
export function readText(bytes: Uint8Array, ext = ''): { text: string; cut: boolean } | null {
  if (bytes.subarray(0, 4096).includes(0)) return null;
  let text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  if (ext === 'json' || ext === 'ipynb') {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // shown as written
    }
  }
  return { text: text.slice(0, MAX_TEXT), cut: text.length > MAX_TEXT };
}

/**
 * Rows of a CSV or TSV (RFC 4180: quoted fields with commas, quotes and line breaks), at most `MAX_ROWS` rows of
 * `MAX_COLUMNS` columns; `cut` when there was more.
 */
export function parseDelimited(text: string, delimiter: ',' | '\t' | ';'): { rows: string[][]; cut: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let cut = false;
  const end = () => {
    row.push(field);
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) end();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      end();
      if (rows.length === MAX_ROWS) {
        cut = true;
        break;
      }
      if (row.length > MAX_COLUMNS) cut = true;
      rows.push(row.slice(0, MAX_COLUMNS));
      row = [];
    } else field += c;
  }
  if (!cut && (field !== '' || row.length)) {
    end();
    if (row.length > MAX_COLUMNS) cut = true;
    rows.push(row.slice(0, MAX_COLUMNS));
  }
  return { rows, cut };
}

/** The delimiter a CSV-like file uses: tab for .tsv, else whichever of `,` `;` the first line has more of. */
export function delimiterOf(text: string, ext: string): ',' | '\t' | ';' {
  if (ext === 'tsv') return '\t';
  const lineEnd = text.search(/\r?\n/);
  const first = text.slice(0, lineEnd < 0 ? 2000 : lineEnd);
  return (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
}

/**
 * The sheets of a workbook given as "Sheet: name" then CSV lines (the desktop reads workbooks so), as tables.
 */
export function workbookSheets(text: string): { name: string; rows: string[][]; cut: boolean }[] {
  const out: { name: string; rows: string[][]; cut: boolean }[] = [];
  const parts = text.split(/^Sheet: (.*)$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const { rows, cut } = parseDelimited(parts[i + 1].replace(/^\r?\n/, ''), ',');
    out.push({ name: parts[i].trim(), rows: rows.filter((r) => r.some((c) => c !== '')), cut });
  }
  return out;
}

/** An SVG's text, as a `data:` image: an <img> never runs its scripts or loads what it links. */
export function svgDataUrl(bytes: Uint8Array): string | null {
  const head = new TextDecoder('utf-8').decode(bytes.subarray(0, 2048));
  if (!/<svg[\s>]/i.test(head)) return null;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/**
 * The image type from the bytes themselves (never trusting the name or the server's header): PNG, JPEG, GIF or WebP,
 * the ones every webview draws; null for anything else, so nothing else becomes a `data:` image.
 */
export function imageType(bytes: Uint8Array): string | null {
  const at = (i: number, ...values: number[]) => values.every((v, k) => bytes[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** `%PDF-` within the first KB (some writers put bytes before it). */
export function isPdf(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  return head.includes('%PDF-');
}

/** The image as a `data:` URL: the CSP's `img-src` allows `'self'` and `data:` only (no `blob:`). */
export function imageDataUrl(bytes: Uint8Array, type: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The image could not be read.'));
    reader.readAsDataURL(new Blob([bytes as BlobPart], { type }));
  });
}
