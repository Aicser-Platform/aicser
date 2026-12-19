'use client';

import { useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Upload } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Field, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Progress } from '@/components/aicser-ui/progress';
import { Textarea } from '@/components/aicser-ui/textarea';
import { matchColumns, MAX_ROWS, nameFor, readTable, valuesOf } from '@/lib/office/mergeFields';
import { useFriendlyMessage } from '@/utils/friendlyError';

/** One copy per row of a list: paste it from a sheet, or choose a CSV file. */
export function FillFromList({ open, onOpenChange, title, variables, make, onDone }: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** The names that can be filled. */
  variables: string[];
  make: (name: string, values: Record<string, string>) => Promise<void>;
  onDone: () => void;
}>) {
  const friendlyMessage = useFriendlyMessage();
  const t = useTranslations('office_fill');
  const file = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [pattern, setPattern] = useState('');
  const [done, setDone] = useState<number | null>(null);
  const stop = useRef(false);
  const table = useMemo(() => readTable(text), [text]);
  const match = useMemo(() => ({ ...matchColumns(variables, table.columns), ...chosen }), [variables, table.columns, chosen]);
  const named = pattern || `${title}${variables[0] ? ` · {${variables[0]}}` : ''}`;
  const ready = table.rows.length > 0 && Object.values(match).some((i) => i >= 0);

  const run = async () => {
    stop.current = false;
    let made = 0;
    try {
      for (const row of table.rows) {
        if (stop.current) break;
        setDone(made);
        const values = valuesOf(row, match);
        await make(nameFor(named, values, made + 1), values);
        made += 1;
      }
      toast.success(t('made', { count: made }));
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(`${t('made', { count: made })} ${friendlyMessage(e)}`);
    } finally {
      setDone(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (done === null) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{variables.length ? t('subtitle') : t('no_variables')}</DialogDescription>
        </DialogHeader>
        {variables.length ? (
          <div className="flex flex-col gap-3">
            <Textarea rows={5} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} placeholder={t('paste')} aria-label={t('paste')} className="font-mono text-xs" />
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Button type="button" size="sm" variant="outline" onClick={() => file.current?.click()}><Upload /> {t('csv')}</Button>
              {table.rows.length ? t('rows', { count: table.rows.length }) : null}
              {table.rows.length >= MAX_ROWS ? ` ${t('most', { count: MAX_ROWS })}` : null}
              <input ref={file} type="file" accept=".csv,.tsv,.txt,text/csv" className="hidden" tabIndex={-1} aria-hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then(setText); }} />
            </div>
            {table.columns.length ? (
              <div className="grid grid-cols-2 gap-2">
                {variables.map((v) => (
                  <Field key={v}>
                    <FieldLabel htmlFor={`fill-${v}`}>{v}</FieldLabel>
                    <NativeSelect id={`fill-${v}`} size="sm" className="w-full" value={String(match[v] ?? -1)} onChange={(e) => setChosen({ ...chosen, [v]: Number(e.target.value) })}>
                      <NativeSelectOption value="-1">{t('leave')}</NativeSelectOption>
                      {table.columns.map((c, i) => <NativeSelectOption key={`${c}${i}`} value={String(i)}>{c}</NativeSelectOption>)}
                    </NativeSelect>
                  </Field>
                ))}
              </div>
            ) : null}
            <Field>
              <FieldLabel htmlFor="fill-name">{t('name')}</FieldLabel>
              <Input id="fill-name" value={named} onChange={(e) => setPattern(e.target.value)} />
            </Field>
            {done !== null ? <Progress value={(done / table.rows.length) * 100} aria-label={t('title')} /> : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => { if (done === null) onOpenChange(false); else stop.current = true; }}>{t(done === null ? 'cancel' : 'stop')}</Button>
          <Button type="button" disabled={!ready || done !== null} onClick={() => void run()}>{t('make', { count: table.rows.length })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
