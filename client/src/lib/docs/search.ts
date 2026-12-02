import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/**
 * Find and replace: every match highlighted, the current one stronger; next/previous wrap around;
 * replace one or all (one undo step). Options: match case, whole words, regular expression
 * (with $1 groups in the replacement). Matches never cross a paragraph boundary.
 */

export interface SearchOptions {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface Match {
  from: number;
  to: number;
  groups: string[];
}

export const searchKey = new PluginKey<SearchState>('docSearch');

interface SearchState {
  options: SearchOptions;
  matches: Match[];
  current: number;
  error: string | null;
}

const EMPTY: SearchOptions = { query: '', caseSensitive: false, wholeWord: false, regex: false };

/** The pattern for these options, or an error message for an invalid regular expression. */
export function patternFor(o: SearchOptions): RegExp | string | null {
  if (!o.query) return null;
  let source = o.regex ? o.query : o.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (o.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(source, `gu${o.caseSensitive ? '' : 'i'}`);
  } catch (error) {
    return error instanceof Error ? error.message : 'Invalid pattern';
  }
}

export function findMatches(doc: PMNode, o: SearchOptions): { matches: Match[]; error: string | null } {
  const pattern = patternFor(o);
  if (pattern === null) return { matches: [], error: null };
  if (typeof pattern === 'string') return { matches: [], error: pattern };
  const matches: Match[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // Text of the block with each character's document position (inline atoms count as one gap).
    let text = '';
    const positions: number[] = [];
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i++) {
          text += child.text[i];
          positions.push(pos + 1 + offset + i);
        }
      } else {
        text += '￼';
        positions.push(pos + 1 + offset);
      }
    });
    pattern.lastIndex = 0;
    for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
      if (m[0].length === 0) {
        pattern.lastIndex++;
        continue;
      }
      const from = positions[m.index]!;
      const to = positions[m.index + m[0].length - 1]! + 1;
      matches.push({ from, to, groups: m.slice(1).map((g) => g ?? '') });
      if (matches.length >= 5000) return false;
    }
    return false;
  });
  return { matches, error: null };
}

/** The replacement text, with $1… and $& expanded when searching by regular expression. */
export function expand(replacement: string, match: Match, matched: string, regex: boolean): string {
  if (!regex) return replacement;
  return replacement.replace(/\$(\d+|&)/g, (_all, g: string) => (g === '&' ? matched : (match.groups[Number(g) - 1] ?? '')));
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    docSearch: {
      setSearch: (options: Partial<SearchOptions>) => ReturnType;
      clearSearch: () => ReturnType;
      findNext: () => ReturnType;
      findPrevious: () => ReturnType;
      replaceCurrent: (replacement: string) => ReturnType;
      replaceAll: (replacement: string) => ReturnType;
    };
  }
}

export function searchState(state: Parameters<typeof searchKey.getState>[0]): SearchState {
  return searchKey.getState(state) ?? { options: EMPTY, matches: [], current: -1, error: null };
}

export const Search = Extension.create({
  name: 'docSearch',
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchKey,
        state: {
          init: () => ({ options: EMPTY, matches: [], current: -1, error: null }),
          apply(tr, prev, _old, next) {
            const meta = tr.getMeta(searchKey) as { options?: SearchOptions; current?: number } | undefined;
            if (!meta && !tr.docChanged) return prev;
            const options = meta?.options ?? prev.options;
            const { matches, error } = findMatches(next.doc, options);
            let current = meta?.current ?? prev.current;
            if (meta?.options) {
              // A new search starts at the first match after the cursor.
              const at = next.selection.from;
              current = matches.length ? Math.max(0, matches.findIndex((m) => m.from >= at)) : -1;
            }
            current = matches.length ? Math.min(Math.max(current, 0), matches.length - 1) : -1;
            return { options, matches, current, error };
          },
        },
        props: {
          decorations(state) {
            const s = searchKey.getState(state);
            if (!s?.matches.length) return DecorationSet.empty;
            return DecorationSet.create(
              state.doc,
              s.matches.map((m, i) =>
                Decoration.inline(m.from, m.to, { class: i === s.current ? 'doc-match doc-match--current' : 'doc-match' })
              )
            );
          },
        },
      }),
    ];
  },
  addCommands() {
    const move =
      (step: number) =>
      () =>
      ({ state, dispatch, view }: { state: any; dispatch: any; view: any }) => {
        const s = searchState(state);
        if (!s.matches.length) return false;
        const current = (s.current + step + s.matches.length) % s.matches.length;
        const m = s.matches[current]!;
        if (dispatch) {
          dispatch(state.tr.setMeta(searchKey, { current }).setSelection(TextSelection.create(state.doc, m.from, m.to)).scrollIntoView());
          view?.focus();
        }
        return true;
      };
    return {
      setSearch:
        (options) =>
        ({ state, dispatch }) => {
          if (dispatch) dispatch(state.tr.setMeta(searchKey, { options: { ...searchState(state).options, ...options } }));
          return true;
        },
      clearSearch:
        () =>
        ({ state, dispatch }) => {
          if (dispatch) dispatch(state.tr.setMeta(searchKey, { options: EMPTY }));
          return true;
        },
      findNext: move(1),
      findPrevious: move(-1),
      replaceCurrent:
        (replacement) =>
        ({ state, dispatch }) => {
          const s = searchState(state);
          const m = s.matches[s.current];
          if (!m) return false;
          if (dispatch) {
            const text = expand(replacement, m, state.doc.textBetween(m.from, m.to), s.options.regex);
            const tr = state.tr.insertText(text, m.from, m.to);
            dispatch(tr.setMeta(searchKey, { current: s.current }));
          }
          return true;
        },
      replaceAll:
        (replacement) =>
        ({ state, dispatch }) => {
          const s = searchState(state);
          if (!s.matches.length) return false;
          if (dispatch) {
            const tr = state.tr;
            // From the end, so earlier positions stay valid; one transaction = one undo step.
            for (const m of [...s.matches].reverse()) {
              const text = expand(replacement, m, state.doc.textBetween(m.from, m.to), s.options.regex);
              tr.insertText(text, m.from, m.to);
            }
            dispatch(tr);
          }
          return true;
        },
    };
  },
});
