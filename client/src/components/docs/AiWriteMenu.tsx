'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import type { Editor, JSONContent } from '@tiptap/react';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { fetchApi } from '@/utils/api';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

type Action = 'rewrite' | 'shorter' | 'longer' | 'fix' | 'professional' | 'friendly' | 'concise' | 'summarize' | 'continue' | 'translate' | 'custom';
type Result = { text: string; note?: string; mode: 'replace' | 'insert_after' };

const ACTIONS: [Action, string][] = [
  ['rewrite', 'Rewrite'],
  ['shorter', 'Make shorter'],
  ['longer', 'Make longer'],
  ['fix', 'Fix spelling and grammar'],
  ['professional', 'More professional'],
  ['friendly', 'More friendly'],
  ['concise', 'Plain and concise'],
  ['summarize', 'Summarize below'],
  ['continue', 'Continue writing'],
];
const LANGUAGES = ['English', 'Vietnamese', 'Thai', 'Khmer', 'Indonesian', 'Chinese (Simplified)'];

/** The AI's plain text (paragraphs, "- " bullets) as document content. */
export function textToContent(text: string): JSONContent[] {
  const out: JSONContent[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim());
    if (!lines.length) continue;
    if (lines.every((l) => /^\s*[-•*]\s+/.test(l))) {
      out.push({
        type: 'bulletList',
        content: lines.map((l) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: l.replace(/^\s*[-•*]\s+/, '') }] }] })),
      });
    } else {
      out.push({ type: 'paragraph', content: [{ type: 'text', text: lines.join(' ') }] });
    }
  }
  return out;
}

/** Docs › AI: work on the selection, preview, then replace it or insert below — nothing changes until you choose. */
export function AiWriteMenu({ editor, title }: Readonly<{ editor: Editor; title: string }>) {
  const uiText = useUiText();
  const [busy, setBusy] = useState<Action | null>(null);
  const [result, setResult] = useState<(Result & { from: number; to: number }) | null>(null);
  const [instruction, setInstruction] = useState('');

  const run = async (action: Action, extra: { instruction?: string; language?: string } = {}) => {
    const { from, to, empty } = editor.state.selection;
    const doc = editor.state.doc;
    // Nothing selected: the paragraph the cursor is in.
    const $from = doc.resolve(from);
    const start = empty ? $from.start() : from;
    const end = empty ? $from.end() : to;
    const selection = doc.textBetween(start, end, '\n\n');
    if (!selection.trim()) {
      toast.info(uiText("Select some text first."));
      return;
    }
    setBusy(action);
    try {
      const out = await fetchApi<Result>('/api/ai/docs/assist', {
        method: 'POST',
        body: JSON.stringify({
          action,
          selection,
          before: doc.textBetween(Math.max(0, start - 3000), start, '\n\n'),
          after: doc.textBetween(end, Math.min(doc.content.size, end + 3000), '\n\n'),
          title,
          ...extra,
        }),
      });
      setResult({ ...out, from: start, to: end });
    } catch (error) {
      toast.error(plainError(error));
    } finally {
      setBusy(null);
    }
  };

  const apply = (how: 'replace' | 'insert_after') => {
    if (!result) return;
    const content = textToContent(result.text);
    const chain = editor.chain().focus();
    if (how === 'replace') chain.insertContentAt({ from: result.from, to: result.to }, content).run();
    else chain.insertContentAt(editor.state.doc.resolve(result.to).after(), content).run();
    setResult(null);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" aria-label={uiText("Write with AI")} disabled={busy !== null}>
            <AicserAvatar size={16} active={!!busy} /> AI
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          {ACTIONS.map(([action, label]) => (
            <DropdownMenuItem key={action} onSelect={() => void run(action)}>
              {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {LANGUAGES.map((language) => (
            <DropdownMenuItem key={language} onSelect={() => void run('translate', { language })}>
              <UiText s="Translate to" /> {language}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <div className="flex gap-1 p-1" onKeyDown={(e) => e.stopPropagation()}>
            <Input
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder={uiText("Or tell the AI what to do…")}
              aria-label={uiText("Instruction for the AI")}
              className="h-8"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && instruction.trim()) void run('custom', { instruction });
              }}
            />
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <Popover open={result !== null} onOpenChange={(open) => !open && setResult(null)}>
        <PopoverTrigger asChild>
          <span className="sr-only" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[32rem] max-w-[90vw]">
          {result ? (
            <div className="flex flex-col gap-3" aria-live="polite">
              <p className="text-xs font-medium text-muted-foreground"><UiText s="AI suggestion — check it before keeping it" /></p>
              <div className="max-h-72 overflow-auto whitespace-pre-wrap rounded border bg-muted/40 p-2 text-sm">{result.text}</div>
              {result.note ? <p className="text-xs text-muted-foreground">{result.note}</p> : null}
              <div className="flex flex-wrap gap-2">
                {result.mode === 'replace' ? (
                  <Button size="sm" onClick={() => apply('replace')}>
                    <UiText s="Replace selection" />
                  </Button>
                ) : null}
                <Button size="sm" variant={result.mode === 'replace' ? 'outline' : 'default'} onClick={() => apply('insert_after')}>
                  <UiText s="Insert below" />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(result.text)}>
                  <UiText s="Copy" />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setResult(null)}>
                  <UiText s="Discard" />
                </Button>
              </div>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </>
  );
}
