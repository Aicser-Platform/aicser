'use client';

import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { pictureOf } from '@/lib/docs/liveChartExport';
import { fetchApi } from '@/utils/api';

const SharedChartRenderer = dynamic(() => import('@/components/charts/SharedChartRenderer'), { ssr: false, loading: () => <div className="h-96 animate-pulse rounded-md bg-muted" /> });

type ChartResponse = { chart?: { title?: string; chartType?: string; chartOptions?: Record<string, unknown>; chartQuery?: Record<string, unknown> }; data?: unknown };

/** A saved chart drawn now, with this person's access, and put on the slide as a picture that can be drawn again. */
export function SlideChartDialog({ chartId, onPicture, onClose }: Readonly<{ chartId: string; onPicture: (src: string, title: string) => void; onClose: () => void }>) {
  const t = useTranslations('office_tabs');
  const holder = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['slide-chart', chartId], queryFn: () => fetchApi<ChartResponse>(`chart/${encodeURIComponent(chartId)}/data`), retry: 1 });
  const chart = q.data?.chart;
  const take = async () => {
    const src = holder.current ? await pictureOf(holder.current) : null;
    if (src) onPicture(src, chart?.title ?? '');
    else toast.error(t('chart_failed'));
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-4xl" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{chart?.title || t('chart')}</DialogTitle></DialogHeader>
        {q.isError ? (
          <p className="m-0 p-6 text-center text-sm text-muted-foreground">{t('chart_failed')}</p>
        ) : (
          <div ref={holder} className="bg-white p-2" style={{ height: 430 }} data-chart-color="light">
            <SharedChartRenderer chartType={chart?.chartType || 'bar'} chartData={q.data?.data} chartOptions={chart?.chartOptions} chartQuery={chart?.chartQuery} isLoading={q.isLoading} minHeight={410} colorMode="light" />
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
          <Button type="button" disabled={!q.data} onClick={() => void take()}>{t('put_on_slide')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
