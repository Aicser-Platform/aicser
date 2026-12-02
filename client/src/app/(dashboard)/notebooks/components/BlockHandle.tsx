'use client';

import React from 'react';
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
  onInsert: (type: CellType) => void;
}) {
  const t = useTranslations('notebooks');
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
        <button type="button" className="nb-block-handle" aria-label={t('add_cell')} disabled={disabled}>
          <Plus className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {items.map((item, index) =>
          item === 'divider' ? (
            <DropdownMenuSeparator key={`divider-${index}`} />
          ) : (
            <DropdownMenuItem key={item.key} onSelect={() => onInsert(item.key)}>
              {TYPE_ICON[item.key]}
              {item.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
