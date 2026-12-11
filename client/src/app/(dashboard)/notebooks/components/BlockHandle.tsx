'use client';

import React, { useRef } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CellType } from '@/services/notebookService';
import { TYPE_ICON } from './NotebookCell';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';

export function BlockHandle({
  disabled,
  onInsert,
}: {
  disabled?: boolean;
  /** Adds a cell below this one; above it when Alt (Option) was held, as in Notion. */
  onInsert: (type: CellType, above: boolean) => void;
}) {
  const t = useTranslations('notebooks');
  const above = useRef(false);
  const items: Array<{ key: CellType; label: string } | 'divider'> = [
    { key: 'markdown', label: t('slash_markdown') },
    { key: 'python', label: t('slash_python') },
    { key: 'sql', label: t('slash_sql') },
    'divider',
    { key: 'chart', label: t('slash_chart') },
    { key: 'pivot', label: t('slash_pivot') },
  ];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button type="button" className="nb-block-handle" aria-label={t('add_cell_below')} title={t('add_cell_below_help')} disabled={disabled} onPointerDown={(e) => { above.current = e.altKey; }} onKeyDown={(e) => { above.current = e.altKey; }}>
          <Plus className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {items.map((item, index) =>
          item === 'divider' ? (
            <DropdownMenuSeparator key={`divider-${index}`} />
          ) : (
            <DropdownMenuItem key={item.key} onSelect={() => onInsert(item.key, above.current)}>
              {TYPE_ICON[item.key]}
              {item.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
