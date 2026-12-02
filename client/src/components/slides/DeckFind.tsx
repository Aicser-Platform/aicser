'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Search } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { countInDeck, replaceInDeck } from '@/lib/slides/find';
import type { PresentationBody } from '@/lib/slides/model';

/** Find and replace in every slide's text, tables and notes. */
export function DeckFind({ body, onGo, onReplace }: Readonly<{ body: PresentationBody; onGo: (slideId: string) => void; onReplace: (next: PresentationBody) => void }>) {
  const t = useTranslations('office_find');
  const [find, setFind] = useState('');
  const [swap, setSwap] = useState('');
  const [at, setAt] = useState(0);
  const hits = countInDeck(body, find);
  return (
    <Popover>
      <PopoverTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={t('title')} title={t('title')}><Search /></Button></PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-2">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!hits.slides.length) return;
            onGo(hits.slides[at % hits.slides.length]!);
            setAt(at + 1);
          }}
        >
          <Input autoFocus className="h-8" value={find} onChange={(e) => { setFind(e.target.value); setAt(0); }} placeholder={t('find')} aria-label={t('find')} />
          <Button type="submit" size="sm" variant="outline" disabled={!hits.count}>{find ? t('next', { count: hits.count }) : t('find')}</Button>
        </form>
        <div className="flex gap-2">
          <Input className="h-8" value={swap} onChange={(e) => setSwap(e.target.value)} placeholder={t('replace')} aria-label={t('replace')} />
          <Button type="button" size="sm" disabled={!hits.count} onClick={() => { onReplace(replaceInDeck(body, find, swap)); toast.success(t('replaced', { count: hits.count })); }}>{t('all')}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
