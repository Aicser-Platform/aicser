'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { cellsOf, cellsText, pasteCells } from '@/lib/slides/table';
import type { SlideElement } from '@/lib/slides/model';

/** A slide table's cells. A range copied from a sheet can be pasted in anywhere. */
export function TableEditor({ element, onSave, onClose }: Readonly<{ element: SlideElement; onSave: (text: string) => void; onClose: () => void }>) {
  const t = useTranslations('office_tabs');
  const [cells, setCells] = useState(() => cellsOf(element));
  const width = cells[0]?.length ?? 1;
  const set = (r: number, c: number, value: string) => setCells(cells.map((row, i) => (i === r ? row.map((v, j) => (j === c ? value : v)) : row)));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('table')}</DialogTitle>
          <DialogDescription>{t('table_paste')}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] overflow-auto">
          <table className="w-full border-collapse">
            <tbody>
              {cells.map((row, r) => (
                <tr key={r}>
                  {row.map((value, c) => (
                    <td key={c} className="border p-0">
                      <input
                        className="w-full min-w-24 border-0 bg-transparent px-2 py-1.5 text-sm outline-offset-[-2px]"
                        aria-label={`${r + 1}, ${c + 1}`}
                        value={value}
                        onChange={(e) => set(r, c, e.target.value)}
                        onPaste={(e) => {
                          const text = e.clipboardData.getData('text/plain');
                          if (!/[\t\n]/.test(text.trim())) return;
                          e.preventDefault();
                          setCells(pasteCells(cells, r, c, text));
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button type="button" size="sm" variant="ghost" disabled={cells.length >= 30} onClick={() => setCells([...cells, Array<string>(width).fill('')])}><Plus /> {t('row_below')}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={width >= 12} onClick={() => setCells(cells.map((r) => [...r, '']))}><Plus /> {t('column_right')}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={cells.length < 2} onClick={() => setCells(cells.slice(0, -1))}><Minus /> {t('delete_row')}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={width < 2} onClick={() => setCells(cells.map((r) => r.slice(0, -1)))}><Minus /> {t('delete_column')}</Button>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
          <Button type="button" onClick={() => { onSave(cellsText(cells)); onClose(); }}>{t('done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
