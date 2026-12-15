'use client';

import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { searchState } from '@/lib/docs/search';
import { UiText, useUiText } from '@/lib/i18n/uiText';

/** Find (⌘F) and replace (⌘H) over the document: all matches highlighted, Enter / ⇧Enter step through them. */
export function FindReplaceBar({
  editor,
  replace: showReplace,
  readOnly,
  onClose,
}: Readonly<{ editor: Editor; replace: boolean; readOnly: boolean; onClose: () => void }>) {
  const uiText = useUiText();
  const [query, setQuery] = useState(() => {
    const { from, to } = editor.state.selection;
    const picked = editor.state.doc.textBetween(from, to);
    return picked.length < 80 && !picked.includes('\n') ? picked : '';
  });
  const [replacement, setReplacement] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(showReplace && !readOnly);
  const findId = useId();
  const focusFind = () => {
    const el = document.getElementById(findId) as HTMLInputElement | null;
    el?.focus();
    return el;
  };
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const st = searchState(e.state);
      return { count: st.matches.length, current: st.current, error: st.error, options: st.options };
    },
  });
  useEffect(() => {
    editor.commands.setSearch({ query });
  }, [editor, query]);
  useEffect(() => {
    focusFind()?.select();
    return () => {
      editor.commands.clearSearch();
    };
  }, [editor]);
  useEffect(() => setReplaceOpen(showReplace && !readOnly), [showReplace, readOnly]);

  const toggle = (key: 'caseSensitive' | 'wholeWord' | 'regex', label: string, short: string) => (
    <Button
      size="sm"
      variant={s.options[key] ? 'secondary' : 'ghost'}
      aria-pressed={s.options[key]}
      title={label}
      aria-label={label}
      className="font-mono"
      onClick={() => editor.commands.setSearch({ [key]: !s.options[key] })}
    >
      {short}
    </Button>
  );

  return (
    <div
      className="flex flex-wrap items-center gap-1 border-b bg-background px-3 py-1"
      role="search"
      aria-label={uiText("Find and replace")}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          editor.commands.focus();
        }
      }}
    >
      <Input
        id={findId}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={uiText("Find in document")}
        aria-label={uiText("Find")}
        aria-invalid={Boolean(s.error)}
        className="h-8 w-56"
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.shiftKey) editor.commands.findPrevious();
            else editor.commands.findNext();
            focusFind();
          }
        }}
      />
      <span className="min-w-20 text-xs text-muted-foreground" aria-live="polite">
        {s.error ? 'Invalid pattern' : query ? (s.count ? `${s.current + 1} of ${s.count}` : 'No results') : ''}
      </span>
      <Button size="icon-sm" variant="ghost" aria-label={uiText("Previous match")} disabled={!s.count} onClick={() => editor.commands.findPrevious()}>
        <ChevronUp />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label={uiText("Next match")} disabled={!s.count} onClick={() => editor.commands.findNext()}>
        <ChevronDown />
      </Button>
      {toggle('caseSensitive', 'Match case', 'Aa')}
      {toggle('wholeWord', 'Whole words', 'W')}
      {toggle('regex', 'Regular expression', '.*')}
      {!readOnly && !replaceOpen ? (
        <Button size="sm" variant="ghost" onClick={() => setReplaceOpen(true)}>
          <UiText s="Replace…" />
        </Button>
      ) : null}
      {replaceOpen ? (
        <>
          <Input
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            placeholder={s.options.regex ? 'Replace with ($1 for groups)' : 'Replace with'}
            aria-label={uiText("Replace with")}
            className="h-8 w-56"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                editor.commands.replaceCurrent(replacement);
              }
            }}
          />
          <Button size="sm" variant="outline" disabled={!s.count} onClick={() => editor.commands.replaceCurrent(replacement)}>
            <UiText s="Replace" />
          </Button>
          <Button size="sm" variant="outline" disabled={!s.count} onClick={() => editor.commands.replaceAll(replacement)}>
            <UiText s="Replace all" />
          </Button>
        </>
      ) : null}
      <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label={uiText("Close find")} onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}
