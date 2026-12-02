'use client';

import { useTranslations } from 'next-intl';
import { Braces } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Field, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { deckVariables } from '@/lib/office/mergeFields';
import type { PresentationBody } from '@/lib/slides/model';

/** The deck's fields: insert one, and the values shown for them when presenting, sharing and exporting. */
export function DeckValues({ body, onInsert, onValues }: Readonly<{ body: PresentationBody; onInsert: (token: string) => void; onValues: (values: Record<string, string>) => void }>) {
  const t = useTranslations('docs_fields');
  const names = deckVariables(body);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={t('fields')} title={t('fields')} data-find={`${t('variable')}|${t('date')}`}><Braces /></Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-3">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get('name') ?? '').replace(/[{}]/g, '').trim();
            if (name) onInsert(`{{${name}}}`);
            e.currentTarget.reset();
          }}
        >
          <Input name="name" maxLength={80} className="h-8" placeholder={t('variable_name')} aria-label={t('variable_name')} />
          <Button type="submit" size="sm">{t('insert')}</Button>
        </form>
        <div className="flex flex-wrap gap-1">
          <Button type="button" size="sm" variant="outline" onClick={() => onInsert('{{date}}')}>{t('date')}</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => onInsert('{{slide}}')}>{t('slide_number')}</Button>
        </div>
        {names.map((name) => (
          <Field key={name}>
            <FieldLabel htmlFor={`deck-${name}`}>{name}</FieldLabel>
            <Input id={`deck-${name}`} className="h-8" maxLength={500} defaultValue={body.variables?.[name] ?? ''} onBlur={(e) => { if (e.target.value !== (body.variables?.[name] ?? '')) onValues({ ...body.variables, [name]: e.target.value }); }} />
          </Field>
        ))}
      </PopoverContent>
    </Popover>
  );
}
