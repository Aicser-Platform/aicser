'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Rows3, Search } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { cn } from '@/lib/ui/utils';
import './officeTabs.css';

export interface OfficeTab {
  id: string;
  label: string;
  content: ReactNode;
  /** Only while something is selected (a table, a picture, a shape): shown in colour, after the others. */
  context?: boolean;
}

/** How much room the tools take. */
type ToolSize = 'labels' | 'compact' | 'hidden';
const SIZE_KEY = 'aicser.office.tools';

interface Found {
  tab: OfficeTab;
  label: string;
  el: HTMLElement;
  off: boolean;
}

const TOOLS = 'button[aria-label], button[data-find], select[aria-label], input[aria-label]';

/** Every tool of the tabs, each once: a tool's own name, or the words of a menu behind it. */
function toolsOf(panels: Map<string, HTMLElement | null>, tabs: OfficeTab[]): Found[] {
  const out: Found[] = [];
  for (const tab of tabs) {
    for (const el of Array.from(panels.get(tab.id)?.querySelectorAll<HTMLElement>(TOOLS) ?? [])) {
      const off = (el as HTMLButtonElement).disabled === true;
      const names = [el.getAttribute('aria-label') ?? '', ...(el.dataset.find ?? '').split('|')].map((n) => n.trim()).filter(Boolean);
      for (const label of names) out.push({ tab, label, el, off });
    }
  }
  return out;
}

/** Uses a tool as a click would: menus open on the press. */
function press(el: HTMLElement): void {
  el.focus();
  if (!(el instanceof HTMLButtonElement)) return;
  if (el.getAttribute('aria-haspopup') === 'menu') el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  else el.click();
}

/**
 * The tools of an office editor, by what people are doing (the same in Docs, Slides and Sheets). Every tool is in one
 * place; what belongs to the thing selected has its own tab while it is selected; any tool can be found by typing its
 * name. The tools show with their names, as
 * icons only, or not at all (a double-click on a tab), as each person likes; that is remembered for all the editors.
 */
export function OfficeTabs({ tabs, end, label, onTab }: Readonly<{
  tabs: OfficeTab[];
  /** Always at hand, at the end of the row of tabs. */
  end?: ReactNode;
  label: string;
  onTab?: (id: string, folded: boolean) => void;
}>) {
  const t = useTranslations('office_tabs');
  const [active, setActive] = useState(tabs[0]?.id ?? '');
  const [size, setSize] = useState<ToolSize>('labels');
  /** What to go back to when hidden tools are shown again. */
  const open = useRef<ToolSize>('labels');
  const folded = size === 'hidden';
  const [finding, setFinding] = useState(false);
  const panels = useRef(new Map<string, HTMLElement | null>());
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const shown = tabs.some((x) => x.id === active) ? active : (tabs[0]?.id ?? '');

  useEffect(() => {
    try {
      const kept = localStorage.getItem(SIZE_KEY);
      if (kept === 'labels' || kept === 'compact' || kept === 'hidden') setSize(kept);
      if (kept === 'compact') open.current = kept;
    } catch {
      // only a convenience
    }
  }, []);
  const choose = (next: ToolSize) => {
    if (next !== 'hidden') open.current = next;
    setSize(next);
    try {
      localStorage.setItem(SIZE_KEY, next);
    } catch {
      // only a convenience
    }
  };
  const fold = (next: boolean) => choose(next ? 'hidden' : open.current);
  const onTabRef = useRef(onTab);
  onTabRef.current = onTab;
  useEffect(() => onTabRef.current?.(shown, folded), [shown, folded]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key === '/' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setFinding(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const go = (step: number) => {
    const at = tabs.findIndex((x) => x.id === shown);
    const next = tabs[(at + step + tabs.length) % tabs.length];
    if (!next) return;
    setActive(next.id);
    buttons.current.get(next.id)?.focus();
  };
  const pick = (found: Found) => {
    setFinding(false);
    setActive(found.tab.id);
    if (folded) fold(false);
    // After the tab has come into view and the search has closed.
    window.setTimeout(() => press(found.el), 60);
  };

  return (
    <div className="border-b bg-background">
      <div className="flex items-center gap-1 overflow-x-auto px-3">
        <div role="tablist" aria-label={label} className="flex min-w-0 items-center gap-0.5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              ref={(el) => { buttons.current.set(tab.id, el); }}
              type="button"
              role="tab"
              id={`tools-tab-${tab.id}`}
              aria-selected={tab.id === shown}
              aria-controls={`tools-${tab.id}`}
              tabIndex={tab.id === shown ? 0 : -1}
              // A click on a tab must not take the selection out of the document.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (folded) fold(false);
                setActive(tab.id);
              }}
              onDoubleClick={() => fold(!folded)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') go(1);
                else if (e.key === 'ArrowLeft') go(-1);
              }}
              className={cn(
                'relative h-8 shrink-0 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary',
                tab.context && 'text-primary',
                tab.id === shown && !folded && 'font-medium text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-0.5 py-0.5">
          <FindTool open={finding} onOpenChange={setFinding} tools={() => toolsOf(panels.current, tabs)} onPick={pick} />
          {end}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={t('size_tools')} title={t('size_tools')}>
                <Rows3 />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup value={size} onValueChange={(v) => choose(v as ToolSize)}>
                <DropdownMenuRadioItem value="labels">{t('labels')}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="compact">{t('compact')}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="hidden">{t('hidden')}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          ref={(el) => { panels.current.set(tab.id, el); }}
          id={`tools-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`tools-tab-${tab.id}`}
          hidden={folded || tab.id !== shown || !tab.content}
        >
          <div role="toolbar" aria-label={tab.label} className={cn('flex min-h-9 flex-nowrap items-center gap-0.5 overflow-x-auto border-t px-3 py-1', tab.id !== 'home' && size === 'labels' && 'office-labels')}>
            {tab.content}
          </div>
        </div>
      ))}
    </div>
  );
}

function FindTool({ open, onOpenChange, tools, onPick }: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; tools: () => Found[]; onPick: (found: Found) => void }>) {
  const t = useTranslations('office_tabs');
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [all, setAll] = useState<Found[]>([]);
  const change = useCallback((next: boolean) => {
    if (next) {
      setQuery('');
      setIndex(0);
    }
    onOpenChange(next);
  }, [onOpenChange]);
  useEffect(() => {
    if (open) setAll(tools());
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? all.filter((f) => words.every((w) => `${f.label} ${f.tab.label}`.toLowerCase().includes(w))).slice(0, 8) : [];
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className="text-muted-foreground" title={`${t('find')} (Alt+/)`} aria-label={t('find')}>
          <Search /> <span className="hidden sm:inline">{t('find')}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-2" onCloseAutoFocus={(e) => e.preventDefault()}>
        <Input
          autoFocus
          value={query}
          placeholder={t('find_placeholder')}
          aria-label={t('find')}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setIndex((i) => Math.min(hits.length - 1, i + 1));
            else if (e.key === 'ArrowUp') setIndex((i) => Math.max(0, i - 1));
            else if (e.key === 'Enter' && hits[index] && !hits[index].off) onPick(hits[index]);
            else return;
            e.preventDefault();
          }}
        />
        {words.length && !hits.length ? <p className="m-0 p-2 text-sm text-muted-foreground">{t('none')}</p> : null}
        <ul className="m-0 mt-1 flex list-none flex-col p-0" role="listbox" aria-label={t('find')}>
          {hits.map((f, i) => (
            <li key={`${f.tab.id}:${f.label}:${i}`}>
              <button
                type="button"
                role="option"
                aria-selected={i === index}
                disabled={f.off}
                onMouseEnter={() => setIndex(i)}
                onClick={() => onPick(f)}
                className={cn('flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm disabled:opacity-60', i === index && 'bg-muted')}
              >
                <span className="truncate">{f.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{f.off ? t('not_now') : f.tab.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
