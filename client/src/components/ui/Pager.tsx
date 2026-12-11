'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';

/** The page numbers to show: first, last and the ones around where you are; 0 stands for a gap. */
export function pageNumbers(page: number, pages: number): number[] {
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return near.flatMap((n, i) => {
    const gap = i ? n - near[i - 1] : 1;
    return gap === 2 ? [n - 1, n] : gap > 2 ? [0, n] : [n];
  });
}

/** Pages of a long list: where you are, how many there are, and how many to show. Nothing when it all fits. */
export function Pager({ page, pageSize, total, onPage, sizes, onPageSize }: {
  page: number; pageSize: number; total: number; onPage: (page: number) => void; sizes?: number[]; onPageSize?: (size: number) => void;
}) {
  const t = useTranslations('pager');
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= Math.min(pageSize, ...(sizes ?? []))) return null;
  return (
    <nav className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground" aria-label={t('label')}>
      <span>{t('range', { from: (page - 1) * pageSize + 1, to: Math.min(total, page * pageSize), total })}</span>
      <div className="flex flex-wrap items-center gap-1">
        {sizes && onPageSize ? (
          <NativeSelect size="sm" className="mr-2" value={String(pageSize)} aria-label={t('size')} onChange={(e) => onPageSize(Number(e.target.value))}>
            {sizes.map((n) => <NativeSelectOption key={n} value={String(n)}>{t('per_page', { n })}</NativeSelectOption>)}
          </NativeSelect>
        ) : null}
        <Button size="icon-sm" variant="ghost" disabled={page <= 1} aria-label={t('previous')} onClick={() => onPage(page - 1)}><ChevronLeft /></Button>
        {pageNumbers(page, pages).map((n, i) => (n ? (
          <Button key={n} size="sm" variant={n === page ? 'secondary' : 'ghost'} aria-current={n === page ? 'page' : undefined} aria-label={t('page', { n })} onClick={() => onPage(n)}>{n}</Button>
        ) : <span key={`gap-${i}`} className="px-1" aria-hidden>…</span>))}
        <Button size="icon-sm" variant="ghost" disabled={page >= pages} aria-label={t('next')} onClick={() => onPage(page + 1)}><ChevronRight /></Button>
      </div>
    </nav>
  );
}
