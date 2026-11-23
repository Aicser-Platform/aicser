'use client';

import React from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CellType } from '@/services/notebookService';
import { TYPE_ICON } from './NotebookCell';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';

export function AddBar({
  onAdd,
  label,
  end = false,
}: {
  onAdd: (type: CellType) => void;
  label: string;
  end?: boolean;
}) {
  const t = useTranslations('notebooks');
  const moreItems: Array<{ key: CellType; label: string }> = [
    { key: 'sql', label: t('type_sql') },
    { key: 'chart', label: t('type_chart') },
    { key: 'pivot', label: t('type_pivot') },
  ];

  return (
    <AicserUi>
      <div className={`nb-add${end ? ' nb-add--end' : ''}`} role="group" aria-label={label}>
        <Button className="nb-add__pill" size="sm" variant="outline" onClick={() => onAdd('python')}>
          {TYPE_ICON.python}
          + {t('add_code')}
        </Button>
        <Button className="nb-add__pill" size="sm" variant="outline" onClick={() => onAdd('markdown')}>
          {TYPE_ICON.markdown}
          + {t('add_markdown')}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="nb-add__more" size="sm" variant="ghost">
              <ChevronDown />
              {t('more_cell_types')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {moreItems.map((item) => (
              <DropdownMenuItem key={item.key} onSelect={() => onAdd(item.key)}>
                {TYPE_ICON[item.key]}
                {item.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </AicserUi>
  );
}
