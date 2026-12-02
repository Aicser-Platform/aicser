'use client';

import type { Editor } from '@tiptap/react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Braces, CalendarDays, FingerprintPattern, PenLine, Stamp, UserRound, type LucideIcon } from 'lucide-react';
import { sharingApi } from '@/lib/office/sharing';
import { fieldsOf, insertField, newFieldId, readDate, today } from '@/lib/docs/smartField';

interface At {
  query: string;
  from: number;
  to: number;
  top: number;
  left: number;
}
interface Pick {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  run: () => void;
}

/** The `@` menu: people, dates, this document's values, and places to sign. */
export function FieldMenu({ editor, canSign }: Readonly<{ editor: Editor; canSign: boolean }>) {
  const t = useTranslations('docs_fields');
  const [at, setAt] = useState<At | null>(null);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const read = () => {
      const { selection } = editor.state;
      const $from = selection.$from;
      if (!selection.empty || !editor.isEditable || $from.parent.type.name === 'codeBlock') return setAt(null);
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
      const match = /(?:^|[\s(])@([^\s@]{0,30}(?: [^\s@]{0,20})?)$/.exec(before);
      if (!match) return setAt(null);
      const query = match[1] ?? '';
      const coords = editor.view.coordsAtPos($from.pos);
      setAt({ query, from: $from.pos - query.length - 1, to: $from.pos, top: coords.bottom + 4, left: coords.left });
    };
    editor.on('selectionUpdate', read);
    editor.on('update', read);
    return () => {
      editor.off('selectionUpdate', read);
      editor.off('update', read);
    };
  }, [editor]);

  const query = at?.query ?? '';
  useEffect(() => setIndex(0), [query]);
  const people = useQuery({ queryKey: ['office-people', query], queryFn: () => sharingApi.people(query), enabled: at !== null, staleTime: 60_000, retry: false });

  if (!at || typeof document === 'undefined') return null;
  const put = (attrs: Parameters<typeof insertField>[1]) => () => {
    editor.chain().focus().deleteRange({ from: at.from, to: at.to }).run();
    insertField(editor, attrs);
    setAt(null);
  };
  const day = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const values = [...new Map(fieldsOf(editor, 'variable').map((f) => [f.label, f])).values()];
  const q = query.toLowerCase();
  const fixed: Pick[] = [
    { id: 'today', label: t('today'), hint: readDate(today()), icon: CalendarDays, run: put({ kind: 'date', value: today() }) },
    { id: 'tomorrow', label: t('tomorrow'), hint: readDate(day(1)), icon: CalendarDays, run: put({ kind: 'date', value: day(1) }) },
    ...values.map((v) => ({ id: `v:${v.label}`, label: v.label, hint: v.value || t('variable'), icon: Braces, run: put({ kind: 'variable', label: v.label, value: v.value }) })),
    ...(canSign
      ? ([['sign', PenLine], ['stamp', Stamp], ['thumb', FingerprintPattern]] as const).map(([mark, icon]) => ({
          id: mark, label: t(`mark_${mark}`), hint: t('place_hint'), icon, run: put({ kind: 'signature', id: newFieldId(), mark }),
        }))
      : []),
  ].filter((p) => p.label.toLowerCase().includes(q));
  const items: Pick[] = [
    ...(people.data?.people ?? []).slice(0, 6).map((p) => ({ id: p.id, label: p.name || p.email || '', hint: p.name ? (p.email ?? '') : '', icon: UserRound, run: put({ kind: 'person', value: p.id, label: p.name || p.email || '' }) })),
    ...fixed,
    ...(query.trim() && !values.some((v) => v.label.toLowerCase() === q)
      ? [{ id: 'new', label: t('new_variable', { name: query.trim() }), hint: t('variable_hint'), icon: Braces, run: put({ kind: 'variable', label: query.trim(), value: '' }) }]
      : []),
  ];
  if (!items.length) return null;
  return <Menu at={at} items={items} index={index} setIndex={setIndex} close={() => setAt(null)} label={t('menu')} />;
}

function Menu({ at, items, index, setIndex, close, label }: Readonly<{ at: At; items: Pick[]; index: number; setIndex: (next: number) => void; close: () => void; label: string }>) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) setIndex((index + step + items.length) % items.length);
      else if (event.key === 'Enter' || event.key === 'Tab') (items[index] ?? items[0]!).run();
      else if (event.key === 'Escape') close();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });
  return createPortal(
    <div className="doc-slash" style={{ top: at.top, left: at.left }} role="listbox" aria-label={label}>
      {items.map((item, i) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={i === index}
          className={`doc-slash__item ${i === index ? 'doc-slash__item--active' : ''}`}
          onMouseDown={(event) => {
            event.preventDefault();
            item.run();
          }}
          onMouseEnter={() => setIndex(i)}
        >
          <item.icon aria-hidden="true" />
          <span className="min-w-0">
            <span className="block truncate">{item.label}</span>
            <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>
          </span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
