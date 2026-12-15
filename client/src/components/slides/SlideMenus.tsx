'use client';

import { useEffect } from 'react';
import { Heading1, List, ListOrdered, Quote, Sigma, Type } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { TextStyle } from '@/lib/slides/model';
import { useUiText } from '@/lib/i18n/uiText';

export interface SlashItem {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  style?: Partial<TextStyle>;
  /** Replaces the `/` command. An equation is typed as TeX the slide already draws. */
  insert?: string;
}

export const SLIDE_SLASH: SlashItem[] = [
  { id: 'text', label: 'Text', hint: 'Plain text', icon: Type, style: { fontSize: 18, bold: false, italic: false, bullets: false, numbered: false } },
  { id: 'title', label: 'Title', hint: 'A large heading', icon: Heading1, style: { fontSize: 32, bold: true, bullets: false, numbered: false } },
  { id: 'bullet', label: 'Bulleted list', hint: 'One point per line', icon: List, style: { bullets: true, numbered: false } },
  { id: 'numbered', label: 'Numbered list', hint: 'A numbered list', icon: ListOrdered, style: { numbered: true, bullets: false } },
  { id: 'quote', label: 'Quote', hint: 'A quoted line', icon: Quote, style: { italic: true, fontSize: 18, bullets: false, numbered: false } },
  { id: 'math', label: 'Equation', hint: 'TeX, drawn with KaTeX', icon: Sigma, insert: '$E = mc^2$' },
];

export function filterSlash(query: string): SlashItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLIDE_SLASH;
  return SLIDE_SLASH.filter((item) => item.label.toLowerCase().includes(q) || item.id.startsWith(q));
}

/** The `/` list while a slide's text is being typed. */
export function SlideSlashMenu({
  query,
  top,
  left,
  index,
  onPick,
}: Readonly<{
  query: string;
  top: number;
  left: number;
  index: number;
  onPick: (item: SlashItem) => void;
}>) {
  const uiText = useUiText();
  const items = filterSlash(query);
  if (items.length === 0) return null;
  return (
    <div
      role="listbox"
      aria-label={uiText("Insert")}
      className="fixed z-50 w-56 overflow-hidden rounded-md border bg-background py-1 text-sm shadow-md"
      style={{ top, left }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.map((item, i) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={i === index}
          className={`flex w-full items-center gap-2 px-2 py-1.5 text-left ${i === index ? 'bg-muted' : ''}`}
          onClick={() => onPick(item)}
        >
          <item.icon className="size-4 shrink-0" />
          <span className="min-w-0">
            <span className="block">{item.label}</span>
            <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Right-click on a slide element. */
export function SlideElementMenu({
  x,
  y,
  canEditText,
  onClose,
  onEdit,
  onDuplicate,
  onDelete,
  onForward,
  onBack,
  onBullets,
  onNumbered,
}: Readonly<{
  x: number;
  y: number;
  canEditText: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onForward: () => void;
  onBack: () => void;
  onBullets: () => void;
  onNumbered: () => void;
}>) {
  useEffect(() => {
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  const item = (label: string, run: () => void) => (
    <button
      type="button"
      className="block w-full px-3 py-1.5 text-left hover:bg-muted"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        run();
        onClose();
      }}
    >
      {label}
    </button>
  );
  return (
    <div
      role="menu"
      className="fixed z-50 w-44 rounded-md border bg-background py-1 text-sm shadow-md"
      style={{ top: y, left: x }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {canEditText ? item('Edit', onEdit) : null}
      {canEditText ? item('Bulleted list', onBullets) : null}
      {canEditText ? item('Numbered list', onNumbered) : null}
      {item('Duplicate', onDuplicate)}
      {item('Bring forward', onForward)}
      {item('Send backward', onBack)}
      {item('Delete', onDelete)}
    </div>
  );
}
