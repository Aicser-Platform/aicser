import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import type { Editor, JSONContent } from '@tiptap/react';
import type { Node as PmNode } from '@tiptap/pm/model';
import {
  applySuggestion, applySuggestions, disableSuggestChanges, enableSuggestChanges, isSuggestChangesEnabled, revertSuggestion, revertSuggestions, suggestChanges,
  suggestChangesKey, transformToSuggestionTransaction,
} from '@handlewithcare/prosemirror-suggest-changes';

/**
 * Suggesting (tracked changes): while it is on, what a person types is marked as added and what they delete as removed,
 * until someone accepts or rejects it. A suggestion's id carries who made it and when, so it travels with the text
 * (edited together, copied, in Word's own tracked changes on export).
 */
export interface SuggestionBy {
  name: string;
  at: number;
}

export const suggestionId = (name: string): string => `${encodeURIComponent(name.slice(0, 60))}|${Date.now().toString(36)}|${Math.random().toString(36).slice(2, 8)}`;

export function suggestionBy(id: unknown): SuggestionBy {
  const [name = '', at = ''] = String(id).split('|');
  try {
    return { name: decodeURIComponent(name), at: Number.parseInt(at, 36) || 0 };
  } catch {
    return { name: '', at: 0 };
  }
}

const ALL = 'insertion deletion modification';
const idAttr = {
  id: {
    default: '',
    parseHTML: (el: HTMLElement) => el.getAttribute('data-suggestion') ?? '',
    renderHTML: (a: Record<string, unknown>) => ({ 'data-suggestion': String(a.id ?? '') }),
  },
};
const change = (name: 'insertion' | 'deletion', tag: 'ins' | 'del') =>
  Mark.create({
    name,
    inclusive: false,
    excludes: ALL,
    addAttributes: () => idAttr,
    parseHTML: () => [{ tag: `${tag}[data-suggestion]` }],
    renderHTML({ HTMLAttributes, mark }) {
      const by = suggestionBy(mark.attrs.id);
      return [tag, mergeAttributes(HTMLAttributes, { class: `doc-${name}`, title: by.name }), 0];
    },
  });

/** The marks; part of every document's schema, so a suggestion shows wherever the document is read. */
export const SuggestionMarks = [
  change('insertion', 'ins'),
  change('deletion', 'del'),
  Mark.create({
    name: 'modification',
    inclusive: false,
    excludes: 'insertion deletion',
    addAttributes() {
      return {
        ...idAttr,
        type: { default: '', rendered: false },
        attrName: { default: null, rendered: false },
        previousValue: { default: null, rendered: false },
        newValue: { default: null, rendered: false },
      };
    },
    parseHTML: () => [{ tag: 'span[data-suggestion]' }],
    renderHTML({ HTMLAttributes }) {
      return ['span', mergeAttributes(HTMLAttributes, { class: 'doc-modification' }), 0];
    },
  }),
  // Blocks (a new paragraph, a removed row) can be suggestions too.
  Extension.create({
    name: 'suggestionBlocks',
    extendNodeSchema(extension) {
      const content = typeof extension.config.content === 'string' ? extension.config.content : '';
      return content && !/inline|text/.test(content) ? { marks: ALL } : {};
    },
  }),
];

/** The mode itself, for the editor. `who` is asked as each change is made. */
export const Suggesting = Extension.create<{ who: () => string }>({
  name: 'suggesting',
  addOptions() {
    return { who: () => '' };
  },
  addProseMirrorPlugins() {
    return [suggestChanges()];
  },
  dispatchTransaction({ transaction, next }) {
    const sync = (transaction.getMeta('y-sync$') ?? {}) as { isUndoRedoOperation?: boolean; isChangeOrigin?: boolean };
    const state = this.editor.state;
    const own =
      isSuggestChangesEnabled(state) &&
      transaction.docChanged &&
      !transaction.getMeta('history$') &&
      !sync.isChangeOrigin &&
      !sync.isUndoRedoOperation &&
      !('skip' in ((transaction.getMeta(suggestChangesKey) as object | undefined) ?? {})) &&
      !transaction.getMeta('notSuggested');
    if (!own) return next(transaction);
    try {
      return next(transformToSuggestionTransaction(transaction, state, () => suggestionId(this.options.who())));
    } catch {
      // A change that can't be shown as a suggestion isn't made silently: nothing happens.
      return undefined;
    }
  },
});

export function setSuggesting(editor: Editor, on: boolean): void {
  (on ? enableSuggestChanges : disableSuggestChanges)(editor.state, editor.view.dispatch);
}

export const isSuggesting = (editor: Editor): boolean => isSuggestChangesEnabled(editor.state);

export interface Suggestion extends SuggestionBy {
  id: string;
  added: string;
  removed: string;
  /** A change that isn't text: formatting, or a block. */
  other: boolean;
  from: number;
  to: number;
}

/** The suggestions in a document, in reading order. */
export function suggestionsIn(doc: PmNode): Suggestion[] {
  const out = new Map<string, Suggestion>();
  doc.descendants((node, pos) => {
    for (const m of node.marks) {
      if (m.type.name !== 'insertion' && m.type.name !== 'deletion' && m.type.name !== 'modification') continue;
      const id = String(m.attrs.id);
      const s = out.get(id) ?? { ...suggestionBy(id), id, added: '', removed: '', other: false, from: pos, to: pos };
      const text = node.isText ? (node.text ?? '') : '';
      if (text && m.type.name === 'insertion') s.added += text;
      else if (text && m.type.name === 'deletion') s.removed += text;
      else s.other = true;
      s.to = pos + node.nodeSize;
      out.set(id, s);
    }
    return true;
  });
  return [...out.values()];
}

/** The placeholder characters a suggested empty line is held open with, once nothing is suggested there. */
function tidy(editor: Editor): void {
  const marks: [number, number][] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || node.marks.some((m) => ALL.includes(m.type.name))) return;
    for (let i = (node.text ?? '').indexOf('\u200B'); i >= 0; i = (node.text ?? '').indexOf('\u200B', i + 1)) marks.push([pos + i, pos + i + 1]);
  });
  if (!marks.length) return;
  const tr = editor.state.tr.setMeta('notSuggested', true);
  for (const [from, to] of marks.reverse()) tr.delete(from, to);
  editor.view.dispatch(tr);
}

const decide = (editor: Editor, command: (state: typeof editor.state, dispatch: typeof editor.view.dispatch) => boolean): boolean => {
  const done = command(editor.state, editor.view.dispatch);
  tidy(editor);
  return done;
};
export const acceptSuggestion = (editor: Editor, id: string): boolean => decide(editor, applySuggestion(id));
export const rejectSuggestion = (editor: Editor, id: string): boolean => decide(editor, revertSuggestion(id));
export const acceptAll = (editor: Editor): boolean => decide(editor, applySuggestions);
export const rejectAll = (editor: Editor): boolean => decide(editor, revertSuggestions);

/** Whether saved content still has suggestions to decide. */
export function hasSuggestions(node: JSONContent | undefined): boolean {
  return Boolean(node && (node.marks?.some((m) => ALL.includes(m.type)) || node.content?.some(hasSuggestions)));
}
