import type { JSONContent } from '@tiptap/react';
import { officeStore } from '@/lib/office/store';
import { z } from 'zod';

export const PAGE_SIZES = {
  a4: { label: 'A4', widthMm: 210, heightMm: 297 },
  a3: { label: 'A3', widthMm: 297, heightMm: 420 },
  a5: { label: 'A5', widthMm: 148, heightMm: 210 },
  letter: { label: 'Letter', widthMm: 215.9, heightMm: 279.4 },
  legal: { label: 'Legal', widthMm: 215.9, heightMm: 355.6 },
  tabloid: { label: 'Tabloid', widthMm: 279.4, heightMm: 431.8 },
} as const;
export type PageSize = keyof typeof PAGE_SIZES;

export const PAGE_MARGINS = {
  normal: { label: 'Normal', mm: 25.4 },
  narrow: { label: 'Narrow', mm: 12.7 },
  moderate: { label: 'Moderate', mm: 19.05 },
  wide: { label: 'Wide', mm: 50.8 },
} as const;
export type PageMargins = keyof typeof PAGE_MARGINS;

const dataImage = z.string().max(500_000).regex(/^data:image\/(png|jpeg|gif|webp);base64,/);

export const PageSetupSchema = z.object({
  size: z.enum(['a4', 'a3', 'a5', 'letter', 'legal', 'tabloid']).default('a4'),
  margins: z.enum(['normal', 'narrow', 'moderate', 'wide']).default('normal'),
  orientation: z.enum(['portrait', 'landscape']).default('portrait'),
  /** Custom sides, in millimetres. Unset sides use the margin preset (older documents have none). */
  marginTop: z.number().min(0).max(100).optional(),
  marginRight: z.number().min(0).max(100).optional(),
  marginBottom: z.number().min(0).max(100).optional(),
  marginLeft: z.number().min(0).max(100).optional(),
  /** Extra inner margin for the binding, in millimetres. */
  gutter: z.number().min(0).max(50).optional(),
  /** Swap the side margins on facing pages (the gutter stays on the inside). */
  mirrorMargins: z.boolean().optional(),
  /** Distance from the page edge to the header and footer, in millimetres. */
  headerFromEdge: z.number().min(0).max(50).optional(),
  footerFromEdge: z.number().min(0).max(50).optional(),
  // Page elements (all optional: documents saved before them have none).
  header: z.string().max(300).optional(),
  headerAlign: z.enum(['left', 'center', 'right']).optional(),
  headerImage: dataImage.optional(),
  headerDate: z.boolean().optional(),
  headerFont: z.string().max(64).optional(),
  headerSize: z.number().min(8).max(24).optional(),
  footer: z.string().max(300).optional(),
  footerAlign: z.enum(['left', 'center', 'right']).optional(),
  footerImage: dataImage.optional(),
  footerDate: z.boolean().optional(),
  footerFont: z.string().max(64).optional(),
  footerSize: z.number().min(8).max(24).optional(),
  pageNumbers: z.enum(['none', 'header', 'footer']).optional(),
  pageNumberAlign: z.enum(['left', 'center', 'right']).optional(),
  pageNumberStyle: z.enum(['number', 'pageOf']).optional(),
  /** Page 1 shows no header, footer or number (a title page). */
  differentFirstPage: z.boolean().optional(),
});
export type PageSetup = z.infer<typeof PageSetupSchema>;

/** Each side of the page, in millimetres. A custom side wins; the rest follow the preset. */
export function pageMarginsMm(page: PageSetup): { top: number; right: number; bottom: number; left: number } {
  const preset = PAGE_MARGINS[page.margins]?.mm ?? PAGE_MARGINS.normal.mm;
  return {
    top: page.marginTop ?? preset,
    right: page.marginRight ?? preset,
    bottom: page.marginBottom ?? preset,
    left: page.marginLeft ?? preset,
  };
}

/** A Docs document: the editor's (TipTap / ProseMirror) JSON plus page setup. */
export const DocumentBodySchema = z.object({
  content: z.record(z.string(), z.unknown()),
  page: PageSetupSchema.default({ size: 'a4', margins: 'normal', orientation: 'portrait' }),
});
export interface DocumentBody extends Record<string, unknown> {
  content: JSONContent;
  page: PageSetup;
}

export const EMPTY_CONTENT: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

export const blankDocument = (): { title: string; body: DocumentBody } => ({
  title: 'Untitled document',
  body: { content: EMPTY_CONTENT, page: { size: 'a4', margins: 'normal', orientation: 'portrait' } },
});

/** Page width and height in mm for the setup's orientation. */
export function pageDimensions(page: PageSetup): { widthMm: number; heightMm: number } {
  const { widthMm, heightMm } = PAGE_SIZES[page.size];
  return page.orientation === 'landscape' ? { widthMm: heightMm, heightMm: widthMm } : { widthMm, heightMm };
}

/** Words in plain text (Khmer has no spaces between words, so a run of Khmer counts as one). */
export function countWords(text: string): number {
  return text.split(/\s+/u).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** The document's plain text (blocks on their own lines), e.g. to count words without an editor. */
export function documentText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  const inner = (node.content ?? []).map(documentText);
  return node.type === 'paragraph' || node.type === 'heading' ? inner.join('') : inner.join('\n');
}

export const documentStore = officeStore<DocumentBody>(
  'document',
  (body) => DocumentBodySchema.parse(body),
  'document'
);
