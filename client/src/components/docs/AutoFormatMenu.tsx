'use client';

import type { Editor } from '@tiptap/react';
import { Palette } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { applyDocAutoFormat, DOC_AUTOFORMATS, type DocAutoFormat } from '@/lib/docs/autoFormat';
import type { PageSetup } from '@/lib/docs/model';

/** Apply a document style — contract, agreement, letter, and the other everyday kinds. */
export function AutoFormatMenu({
  editor,
  title,
  onPage,
  onTitle,
}: Readonly<{
  editor: Editor;
  title: string;
  onPage: (page: PageSetup) => void;
  onTitle: (title: string) => void;
}>) {
  const groups = [...new Set(DOC_AUTOFORMATS.map((s) => s.group))];
  const apply = (style: DocAutoFormat) => {
    const result = applyDocAutoFormat(editor, style);
    onPage(result.page);
    const untitled = !title.trim() || title === 'Untitled document';
    if (result.title && untitled) onTitle(result.title);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label="AutoFormat" title="AutoFormat" onMouseDown={(e) => e.preventDefault()}>
          <Palette />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72" onCloseAutoFocus={(e) => e.preventDefault()}>
        {groups.map((group, index) => (
          <DropdownMenuGroup key={group}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{group}</DropdownMenuLabel>
            {DOC_AUTOFORMATS.filter((s) => s.group === group).map((style) => (
              <DropdownMenuItem key={style.key} onSelect={() => apply(style)}>
                <span className="min-w-0">
                  <span className="block">{style.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{style.description}</span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
