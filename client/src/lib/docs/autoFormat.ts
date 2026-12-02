import type { Editor } from '@tiptap/react';
import type { JSONContent } from '@tiptap/react';
import type { Transaction } from '@tiptap/pm/state';
import { fontStack } from '@/lib/office/fonts';
import { documentText, type PageSetup } from './model';
import { DOC_TEMPLATES } from './templates';

/** A look for a document: type, page, and the structure to start from when the page is still empty. */

const stack = (name: string) => fontStack(name) ?? name;

export interface DocAutoFormat {
  key: string;
  name: string;
  description: string;
  group: 'Business documents' | 'General';
  /** Template inserted when the document has no text yet. */
  templateKey?: string;
  page: PageSetup;
  bodyFont: string;
  bodySize: string;
  headingFont: string;
  align: 'left' | 'justify';
  titleAlign: 'left' | 'center';
}

const page = (patch: Partial<PageSetup>): PageSetup => ({
  size: 'a4',
  margins: 'normal',
  orientation: 'portrait',
  pageNumbers: 'footer',
  pageNumberAlign: 'right',
  pageNumberStyle: 'pageOf',
  ...patch,
});

const look = (
  key: string,
  name: string,
  description: string,
  group: DocAutoFormat['group'],
  templateKey: string | undefined,
  body: string,
  heading: string,
  align: DocAutoFormat['align'],
  titleAlign: DocAutoFormat['titleAlign'],
  margins: PageSetup['margins']
): DocAutoFormat => ({
  key,
  name,
  description,
  group,
  templateKey,
  page: page({ margins }),
  bodyFont: stack(body),
  bodySize: '11pt',
  headingFont: stack(heading),
  align,
  titleAlign,
});

export const DOC_AUTOFORMATS: DocAutoFormat[] = [
  look('formal_contract', 'Contract', 'Parties, recitals, numbered terms and signature blocks. Justified serif.', 'Business documents', 'formal_contract', 'Garamond', 'Garamond', 'justify', 'center', 'narrow'),
  look('contract', 'Service agreement', 'Services, fees, term, IP and liability. Justified serif.', 'Business documents', 'contract', 'Georgia', 'Georgia', 'justify', 'center', 'normal'),
  look('proposal', 'Proposal', 'Their situation, your approach, deliverables, price.', 'Business documents', 'proposal', 'Calibri', 'Calibri', 'left', 'left', 'normal'),
  look('quote', 'Quote', 'Line items, totals and how to accept.', 'Business documents', 'quote', 'Calibri', 'Calibri', 'left', 'left', 'narrow'),
  look('invoice', 'Invoice', 'Seller and buyer, lines, tax and how to pay.', 'Business documents', 'invoice', 'Calibri', 'Calibri', 'left', 'left', 'narrow'),
  look('sow', 'Statement of work', 'Scope, deliverables, milestones and acceptance.', 'Business documents', 'sow', 'Calibri', 'Calibri', 'left', 'left', 'normal'),
  look('report', 'Report', 'Title, summary, findings and recommendations.', 'General', 'report', 'Calibri', 'Calibri', 'left', 'left', 'normal'),
  look('letter', 'Letter', 'Sender, recipient, date and sign-off.', 'General', 'letter', 'Georgia', 'Georgia', 'left', 'left', 'normal'),
  look('memo', 'Memo', 'To, from, date, subject and the note.', 'General', 'memo', 'Calibri', 'Calibri', 'left', 'left', 'normal'),
  look('meeting', 'Meeting notes', 'Attendees, agenda, decisions and actions.', 'General', 'meeting', 'Calibri', 'Calibri', 'left', 'left', 'normal'),
  look('resume', 'Résumé', 'Experience, education and skills. Narrow margins.', 'General', 'resume', 'Calibri', 'Calibri', 'left', 'center', 'narrow'),
];

export const docAutoFormat = (key: string) => DOC_AUTOFORMATS.find((s) => s.key === key);

export const documentIsBlank = (content: JSONContent) => documentText(content).trim().length < 2;

const headingSize = (level: number) => (level <= 1 ? '18pt' : level === 2 ? '14pt' : '12pt');

/**
 * Dress the document in a style. An empty document also receives that style's sections.
 * Returns the page setup to store, and a title when the empty document was given one.
 */
export function applyDocAutoFormat(
  editor: Editor,
  style: DocAutoFormat
): { page: PageSetup; title?: string } {
  const blank = documentIsBlank(editor.getJSON() as JSONContent);
  const template = blank && style.templateKey ? DOC_TEMPLATES.find((t) => t.key === style.templateKey) : undefined;
  const made = template?.make();
  // One transaction: inserting the template and painting it undo together.
  editor
    .chain()
    .focus()
    .command(({ tr, state }) => {
      if (made) {
        const node = state.schema.nodeFromJSON(made.body.content);
        tr.replaceWith(0, state.doc.content.size, node.content);
      }
      paintDoc(tr, style);
      return true;
    })
    .focus('start')
    .run();
  return { page: style.page, title: made?.title };
}

function paintDoc(tr: Transaction, style: DocAutoFormat) {
  const mark = tr.doc.type.schema.marks.textStyle;
  const blocks: { pos: number; name: string; attrs: Record<string, unknown>; nodeSize: number; contentSize: number }[] = [];
  tr.doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph' || node.type.name === 'heading') {
      blocks.push({ pos, name: node.type.name, attrs: node.attrs, nodeSize: node.nodeSize, contentSize: node.content.size });
    }
  });
  // Later blocks first, so a markup step does not move the positions still to come.
  for (const block of blocks.reverse()) {
    const named = block.attrs.blockStyle as string | null;
    const heading = block.name === 'heading';
    const title = named === 'title' || named === 'subtitle';
    const font = heading || title ? style.headingFont : style.bodyFont;
    const size = title ? (named === 'title' ? '22pt' : '13pt') : heading ? headingSize(Number(block.attrs.level) || 1) : style.bodySize;
    const align = title || (heading && Number(block.attrs.level) === 1) ? style.titleAlign : style.align;
    if (block.attrs.textAlign !== align) tr.setNodeMarkup(block.pos, undefined, { ...block.attrs, textAlign: align });
    if (mark && block.contentSize > 0) {
      tr.addMark(block.pos + 1, block.pos + block.nodeSize - 1, mark.create({ fontFamily: font, fontSize: size }));
    }
  }
}
