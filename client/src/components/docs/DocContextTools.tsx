'use client';

import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDownAZ, ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpAZ, ArrowUpToLine, Columns3, PaintBucket,
  PanelTop, Replace, Rows3, TableCellsMerge, TableCellsSplit, TableColumnsSplit, Text, Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { ColorPicker, ToolButton, ToolGroup } from '@/components/office/Toolbar';
import { pickImages } from '@/lib/office/files';
import { canSort, evenColumns, setCellColor, sortRows, tableToText } from '@/lib/docs/tableTools';
import { useFriendlyMessage } from '@/utils/friendlyError';

/** What can be done with the table the cursor is in. */
export function TableTools({ editor }: Readonly<{ editor: Editor }>) {
  const t = useTranslations('office_tabs');
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      merge: e.can().mergeCells(),
      split: e.can().splitCell(),
      sort: canSort(e),
      color: ((e.getAttributes('tableCell').background ?? e.getAttributes('tableHeader').background) as string | null | undefined) ?? null,
    }),
  });
  const chain = () => editor.chain().focus();
  return (
    <>
      <ToolGroup label={t('rows_columns')}>
        <ToolButton label={t('row_above')} onClick={() => chain().addRowBefore().run()}><ArrowUpToLine /></ToolButton>
        <ToolButton label={t('row_below')} onClick={() => chain().addRowAfter().run()}><ArrowDownToLine /></ToolButton>
        <ToolButton label={t('column_left')} onClick={() => chain().addColumnBefore().run()}><ArrowLeftToLine /></ToolButton>
        <ToolButton label={t('column_right')} onClick={() => chain().addColumnAfter().run()}><ArrowRightToLine /></ToolButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={t('delete_part')} title={t('delete_part')} data-find={`${t('delete_row')}|${t('delete_column')}|${t('delete_table')}`} onMouseDown={(e) => e.preventDefault()}><Trash2 /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenuItem onSelect={() => chain().deleteRow().run()}><Rows3 /> {t('delete_row')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => chain().deleteColumn().run()}><Columns3 /> {t('delete_column')}</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => chain().deleteTable().run()}><Trash2 /> {t('delete_table')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ToolGroup>
      <ToolGroup label={t('cells')}>
        <ToolButton label={t('merge_cells')} disabled={!s.merge} onClick={() => chain().mergeCells().run()}><TableCellsMerge /></ToolButton>
        <ToolButton label={t('split_cell')} disabled={!s.split} onClick={() => chain().splitCell().run()}><TableCellsSplit /></ToolButton>
        <ColorPicker label={t('cell_color')} icon={<PaintBucket />} value={s.color} onPick={(c) => setCellColor(editor, c)} />
        <ToolButton label={t('header_row')} onClick={() => chain().toggleHeaderRow().run()}><PanelTop /></ToolButton>
        <ToolButton label={t('even_columns')} onClick={() => evenColumns(editor)}><TableColumnsSplit /></ToolButton>
      </ToolGroup>
      <ToolGroup label={t('data')} last>
        <ToolButton label={t('sort_up')} disabled={!s.sort} onClick={() => sortRows(editor, 1)}><ArrowDownAZ /></ToolButton>
        <ToolButton label={t('sort_down')} disabled={!s.sort} onClick={() => sortRows(editor, -1)}><ArrowUpAZ /></ToolButton>
        <ToolButton label={t('to_text')} onClick={() => tableToText(editor)}><Text /></ToolButton>
      </ToolGroup>
    </>
  );
}

const WIDTHS = [25, 50, 75, 100];

/** What can be done with the selected picture. `contentWidth`: the page's text width in pixels. */
export function PictureTools({ editor, contentWidth }: Readonly<{ editor: Editor; contentWidth: number }>) {
  const friendlyMessage = useFriendlyMessage();
  const t = useTranslations('office_tabs');
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => e.getAttributes('image') as { src?: string; alt?: string; width?: number | null; align?: string | null },
  });
  const [alt, setAlt] = useState<string | null>(null);
  const set = (attrs: Record<string, unknown>) => editor.chain().focus().updateAttributes('image', attrs).run();
  const share = s.width ? Math.round((Number(s.width) / contentWidth) * 100) : 0;
  return (
    <>
      <ToolGroup label={t('size')}>
        <NativeSelect size="sm" aria-label={t('picture_width')} className="w-28" value={WIDTHS.includes(share) ? String(share) : ''} onChange={(e) => set({ width: e.target.value ? Math.round((contentWidth * Number(e.target.value)) / 100) : null, height: null })}>
          <NativeSelectOption value="">{t('own_size')}</NativeSelectOption>
          {WIDTHS.map((w) => <NativeSelectOption key={w} value={String(w)}>{`${w}%`}</NativeSelectOption>)}
        </NativeSelect>
      </ToolGroup>
      <ToolGroup label={t('place')}>
        {([[null, 'picture_left', AlignLeft], ['center', 'picture_center', AlignCenter], ['right', 'picture_right', AlignRight]] as const).map(([align, label, Icon]) => (
          <ToolButton key={label} label={t(label)} pressed={(s.align ?? null) === align} onClick={() => set({ align })}><Icon /></ToolButton>
        ))}
      </ToolGroup>
      <ToolGroup label={t('picture')} last>
        <Input
          aria-label={t('alt_text')}
          placeholder={t('alt_text')}
          className="h-7 w-56"
          maxLength={300}
          value={alt ?? s.alt ?? ''}
          onChange={(e) => setAlt(e.target.value)}
          onBlur={() => {
            if (alt !== null && alt !== (s.alt ?? '')) editor.chain().updateAttributes('image', { alt }).run();
            setAlt(null);
          }}
        />
        <ToolButton
          label={t('replace_picture')}
          onClick={() => {
            pickImages(1)
              .then(([image]) => image && set({ src: image.dataUrl, width: null, height: null }))
              .catch((e: unknown) => toast.error(friendlyMessage(e)));
          }}
        >
          <Replace />
        </ToolButton>
        <ToolButton label={t('delete_picture')} onClick={() => editor.chain().focus().deleteSelection().run()}><Trash2 /></ToolButton>
      </ToolGroup>
    </>
  );
}
