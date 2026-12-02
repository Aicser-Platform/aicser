'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import { filterRegion, findIn, looksLikeHeader, replaceIn, sortRegion, valuesIn, type DataModel, type Hit, type Region } from './sheetDataTools';

const columnName = (n: number): string => (n > 26 ? columnName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

/** Sort the block by a column, or show only some of its values. */
export function SortFilterDialog({ model, region, kind, start, onDone, onClose }: Readonly<{
  model: DataModel;
  region: Region;
  kind: 'sort' | 'filter';
  /** The column the person is in, within the block. */
  start: number;
  onDone: (message: string) => void;
  onClose: () => void;
}>) {
  const t = useTranslations('sheet_data');
  const [header, setHeader] = useState(() => looksLikeHeader(model, region));
  const [column, setColumn] = useState(start);
  const [direction, setDirection] = useState<'up' | 'down'>('up');
  const [query, setQuery] = useState('');
  const values = useMemo(() => (kind === 'filter' ? valuesIn(model, region, column, header) : []), [kind, model, region, column, header]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const names = Array.from({ length: region.columns }, (_, c) => (header && model.getFormattedCellValue(region.sheet, region.row, region.column + c)) || columnName(region.column + c));
  const seen = values.filter((v) => v.value.toLowerCase().includes(query.toLowerCase())).slice(0, 300);

  const apply = () => {
    if (kind === 'sort') {
      sortRegion(model, region, column, direction === 'up' ? 1 : -1, header);
      onDone(t('sorted', { name: names[column] ?? '' }));
    } else {
      const keep = new Set(values.map((v) => v.value).filter((v) => !off.has(v)));
      onDone(t('showing', { count: filterRegion(model, region, column, header, off.size ? keep : null) }));
    }
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t(kind)}</DialogTitle></DialogHeader>
        <div className="flex flex-col gap-3">
          <NativeSelect className="w-full" aria-label={t('column')} value={String(column)} onChange={(e) => { setColumn(Number(e.target.value)); setOff(new Set()); }}>
            {names.map((n, i) => <NativeSelectOption key={i} value={String(i)}>{n}</NativeSelectOption>)}
          </NativeSelect>
          {kind === 'sort' ? (
            <Segmented label={t('sort')} value={direction} onChange={setDirection} options={[{ value: 'up', label: t('ascending') }, { value: 'down', label: t('descending') }]} />
          ) : (
            <>
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('find_value')} aria-label={t('find_value')} className="h-8" />
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setOff(new Set())}>{t('all')}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setOff(new Set(values.map((v) => v.value)))}>{t('no_values')}</Button>
              </div>
              <div className="max-h-64 overflow-y-auto rounded-md border p-2">
                {seen.map((v) => (
                  <label key={v.value} className="flex items-center gap-2 py-0.5 text-sm">
                    <Checkbox checked={!off.has(v.value)} onCheckedChange={(on) => { const next = new Set(off); if (on === true) next.delete(v.value); else next.add(v.value); setOff(next); }} />
                    <span className="min-w-0 flex-1 truncate">{v.value || t('empty')}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{v.count}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={header} onCheckedChange={(v) => setHeader(v === true)} />
            <span>{t('has_header')}</span>
          </label>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
          <Button type="button" disabled={kind === 'filter' && off.size === values.length && values.length > 0} onClick={apply}>{t(kind)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Find text in the block or selection, go through it, or replace it. */
export function FindDialog({ model, region, onGo, onDone, onClose }: Readonly<{ model: DataModel; region: Region; onGo: (hit: Hit) => void; onDone: (message: string) => void; onClose: () => void }>) {
  const t = useTranslations('office_find');
  const [find, setFind] = useState('');
  const [swap, setSwap] = useState('');
  const [at, setAt] = useState(0);
  const hits = useMemo(() => findIn(model, region, find), [model, region, find]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('title')}</DialogTitle></DialogHeader>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const hit = hits[at % Math.max(1, hits.length)]; if (hit) { onGo(hit); setAt(at + 1); } }}>
          <Input autoFocus value={find} onChange={(e) => { setFind(e.target.value); setAt(0); }} placeholder={t('find')} aria-label={t('find')} />
          <Button type="submit" variant="outline" disabled={!hits.length}>{find ? t('next', { count: hits.length }) : t('find')}</Button>
        </form>
        <div className="flex gap-2">
          <Input value={swap} onChange={(e) => setSwap(e.target.value)} placeholder={t('replace')} aria-label={t('replace')} />
          <Button type="button" disabled={!hits.length} onClick={() => { onDone(t('replaced', { count: replaceIn(model, region, find, swap) })); onClose(); }}>{t('all')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Which separator one column becomes several at. */
export function SplitDialog({ onSplit, onClose }: Readonly<{ onSplit: (separator: string) => void; onClose: () => void }>) {
  const t = useTranslations('sheet_data');
  const [separator, setSeparator] = useState(',');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('split')}</DialogTitle></DialogHeader>
        <NativeSelect className="w-full" aria-label={t('separator')} value={separator} onChange={(e) => setSeparator(e.target.value)}>
          {([[',', 'comma'], [';', 'semicolon'], [' ', 'space'], ['-', 'dash'], ['/', 'slash'], ['|', 'bar']] as const).map(([v, k]) => <NativeSelectOption key={k} value={v}>{t(k)}</NativeSelectOption>)}
        </NativeSelect>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
          <Button type="button" onClick={() => { onSplit(separator); onClose(); }}>{t('split')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
