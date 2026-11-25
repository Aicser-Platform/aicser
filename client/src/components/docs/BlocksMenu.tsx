'use client';

import type { Editor, JSONContent } from '@tiptap/react';
import { useTranslations } from 'next-intl';
import { Blocks } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { newFieldId, today } from '@/lib/docs/smartField';

const text = (t: string): JSONContent => ({ type: 'text', text: t });
const p = (...c: JSONContent[]): JSONContent => ({ type: 'paragraph', ...(c.length ? { content: c } : {}) });
const h = (t: string): JSONContent => ({ type: 'heading', attrs: { level: 2 }, content: [text(t)] });
const cell = (type: 'tableHeader' | 'tableCell', ...c: JSONContent[]): JSONContent => ({ type, content: [p(...c)] });
const table = (head: string[], rows: number): JSONContent => ({
  type: 'table',
  content: [
    { type: 'tableRow', content: head.map((x) => cell('tableHeader', text(x))) },
    ...Array.from({ length: rows }, () => ({ type: 'tableRow', content: head.map(() => cell('tableCell')) })),
  ],
});
const date = (): JSONContent => ({ type: 'smartField', attrs: { kind: 'date', id: null, label: '', value: today(), mark: null, email: null } });
const sign = (label: string): JSONContent => ({ type: 'smartField', attrs: { kind: 'signature', id: newFieldId(), label, value: '', mark: 'sign', email: null } });

/** Pieces people build the same way each time, ready to fill in. */
export function BlocksMenu({ editor }: Readonly<{ editor: Editor }>) {
  const t = useTranslations('docs_blocks');
  const blocks: [string, () => JSONContent[]][] = [
    ['meeting', () => [h(t('meeting')), p(text(`${t('date')}: `), date()), p(text(`${t('attendees')}: `)), h(t('notes')), p(), h(t('actions')), table([t('task'), t('owner'), t('due')], 3)]],
    ['tasks', () => [table([t('task'), t('owner'), t('status'), t('due')], 4)]],
    ['decisions', () => [table([t('decision'), t('why'), t('owner'), t('date')], 3)]],
    ['risks', () => [table([t('risk'), t('likelihood'), t('impact'), t('response'), t('owner')], 3)]],
    ['budget', () => [table([t('item'), t('quantity'), t('unit_price'), t('amount')], 4)]],
    ['contacts', () => [table([t('name'), t('role'), t('email'), t('phone')], 3)]],
    ['signatures', () => [{ type: 'table', content: [{ type: 'tableRow', content: [cell('tableCell', sign(t('party_one'))), cell('tableCell', sign(t('party_two')))] }, { type: 'tableRow', content: [cell('tableCell', text(`${t('date')}: `), date()), cell('tableCell', text(`${t('date')}: `), date())] }] }]],
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={t('title')} title={t('title')} data-find={blocks.map(([k]) => t(k as never)).join('|')} onMouseDown={(e) => e.preventDefault()}><Blocks /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
        {blocks.map(([key, make]) => (
          <DropdownMenuItem key={key} onSelect={() => editor.chain().focus().insertContent([...make(), p()]).run()}>{t(key as never)}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
