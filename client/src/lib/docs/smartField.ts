import { mergeAttributes, Node } from '@tiptap/core';
import type { Editor, JSONContent, NodeViewRenderer } from '@tiptap/react';
import type { DocumentSeal, MarkKind } from './seals';

/**
 * A field in the text (server: office_files/fields.py): a person, a date, a named value that says the same everywhere it
 * is used, or a place to sign. A mark someone applies is never written into the text (that would change what was
 * signed): it is drawn in its place from the document's seals.
 */
export type FieldKind = 'person' | 'date' | 'variable' | 'signature';

export interface FieldAttrs {
  kind: FieldKind;
  /** The place to sign; a seal names it. */
  id: string | null;
  /** The person's name, the variable's name, or who signs here. */
  label: string;
  /** The person's id, the date (YYYY-MM-DD) or the variable's value. */
  value: string;
  mark: MarkKind | null;
  email: string | null;
}

const ATTRS = ['kind', 'id', 'label', 'value', 'mark', 'email'] as const;

export const newFieldId = (): string => `sig-${(globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, '').slice(0, 16)}`;

export const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** A date as people read it, in the reader's language. */
export function readDate(value: string, locale?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return value;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });
}

/** What a field says, in plain text. */
export function fieldText(a: Partial<FieldAttrs>): string {
  if (a.kind === 'person') return `@${a.label ?? ''}`;
  if (a.kind === 'date') return readDate(a.value ?? '');
  if (a.kind === 'signature') return `[${a.label || 'Signature'}]`;
  return a.value || a.label || '';
}

export const SmartField = Node.create<{ view: NodeViewRenderer | null }>({
  name: 'smartField',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,

  addOptions() {
    return { view: null };
  },
  addAttributes() {
    return Object.fromEntries(
      ATTRS.map((name) => [
        name,
        {
          default: name === 'label' || name === 'value' ? '' : null,
          parseHTML: (el: HTMLElement) => el.getAttribute(`data-field-${name}`) ?? (name === 'label' || name === 'value' ? '' : null),
          renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { [`data-field-${name}`]: String(attrs[name]) } : {}),
        },
      ]),
    );
  },
  parseHTML() {
    return [{ tag: 'span[data-field-kind]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: `doc-field doc-field--${node.attrs.kind}` }), fieldText(node.attrs as FieldAttrs)];
  },
  renderText({ node }) {
    return fieldText(node.attrs as FieldAttrs);
  },
  addNodeView() {
    return this.options.view;
  },
});

export interface PlacedField extends FieldAttrs {
  pos: number;
}

export function fieldsOf(editor: Editor, kind: FieldKind): PlacedField[] {
  const out: PlacedField[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'smartField' && node.attrs.kind === kind) out.push({ ...(node.attrs as FieldAttrs), pos });
  });
  return out;
}

export function insertField(editor: Editor, attrs: Partial<FieldAttrs> & { kind: FieldKind }): void {
  editor.chain().focus().insertContent([{ type: 'smartField', attrs: { id: null, label: '', value: '', mark: null, email: null, ...attrs } }, { type: 'text', text: ' ' }]).run();
}

/** Changes a variable everywhere it is used, as one step. */
export function setVariable(editor: Editor, label: string, value: string): void {
  editor.commands.command(({ tr }) => {
    for (const f of fieldsOf(editor, 'variable')) if (f.label === label) tr.setNodeAttribute(f.pos, 'value', value);
    return true;
  });
}

/** A place to sign at the end of the document, for a document that has none. Its id. */
export function addSignaturePlace(editor: Editor, label: string, mark: MarkKind): string {
  const id = newFieldId();
  editor
    .chain()
    .insertContentAt(editor.state.doc.content.size, [
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'smartField', attrs: { kind: 'signature', id, label, value: '', mark, email: null } }] },
    ])
    .run();
  return id;
}

/** For files that can't show fields (Word): words in place of fields, and the mark's picture where someone signed. */
export function withFieldText(doc: JSONContent, seals: Pick<DocumentSeal, 'field_id' | 'mark_image' | 'signer_name' | 'created_at'>[]): JSONContent {
  const swap = (node: JSONContent): JSONContent[] => {
    if (node.type !== 'smartField') return [node.content ? { ...node, content: node.content.flatMap(swap) } : node];
    const a = node.attrs as FieldAttrs;
    const seal = a.kind === 'signature' ? seals.find((s) => s.field_id && s.field_id === a.id) : undefined;
    if (seal) {
      const when = seal.created_at ? `, ${new Date(seal.created_at).toLocaleDateString()}` : '';
      return [{ type: 'image', attrs: { src: seal.mark_image, width: 180, alt: seal.signer_name } }, { type: 'text', text: ` ${seal.signer_name}${when}` }];
    }
    const text = a.kind === 'signature' ? `${a.label ? `${a.label}: ` : ''}______________________` : fieldText(a);
    return text ? [{ type: 'text', text }] : [];
  };
  return swap(doc)[0] ?? doc;
}
