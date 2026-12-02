'use client';

import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { useFormatter, useTranslations } from 'next-intl';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { acceptAll, acceptSuggestion, rejectAll, rejectSuggestion, suggestionsIn } from '@/lib/docs/suggest';

/** The suggestions waiting for a decision, in reading order. */
export function SuggestionsPanel({ editor, canDecide, onClose }: Readonly<{ editor: Editor; canDecide: boolean; onClose: () => void }>) {
  const t = useTranslations('docs_suggest');
  const format = useFormatter();
  const list = useEditorState({ editor, selector: ({ editor: e }) => suggestionsIn(e.state.doc) });
  return (
    <aside className="flex h-full min-h-0 flex-col border-l bg-background" aria-label={t('title')}>
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <h2 className="m-0 flex-1 truncate text-sm font-medium">{t('title')}{list.length ? ` (${list.length})` : ''}</h2>
        {canDecide && list.length > 1 ? (
          <>
            <Button size="sm" variant="ghost" className="px-1.5 text-xs" onClick={() => acceptAll(editor)}>{t('accept_all')}</Button>
            <Button size="sm" variant="ghost" className="px-1.5 text-xs" onClick={() => rejectAll(editor)}>{t('reject_all')}</Button>
          </>
        ) : null}
        <Button size="icon-sm" variant="ghost" aria-label={t('close')} onClick={onClose}><X /></Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {list.length === 0 ? <Empty description={t('none')} /> : null}
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {list.map((s) => (
            <li key={s.id} className="rounded-md border p-2">
              <button
                type="button"
                className="block w-full border-0 bg-transparent p-0 text-left text-sm"
                onClick={() => editor.chain().setTextSelection({ from: s.from, to: s.to }).scrollIntoView().focus().run()}
              >
                <span className="block text-xs text-muted-foreground">{[s.name, s.at ? format.relativeTime(new Date(s.at)) : null].filter(Boolean).join(' · ')}</span>
                {s.removed ? <span className="doc-deletion block truncate">{s.removed}</span> : null}
                {s.added ? <span className="doc-insertion block truncate">{s.added}</span> : null}
                {!s.added && !s.removed ? <span className="block">{t('format')}</span> : null}
              </button>
              {canDecide ? (
                <div className="mt-1 flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => acceptSuggestion(editor, s.id)}><Check /> {t('accept')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => rejectSuggestion(editor, s.id)}><X /> {t('reject')}</Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
