'use client';

import { useQuery } from '@tanstack/react-query';
import type { NodeViewProps } from '@tiptap/react';
import { NodeViewWrapper } from '@tiptap/react';
import { BarChart3, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import dynamic from 'next/dynamic';
import { Button } from '@/components/aicser-ui/button';
import { fetchApi } from '@/utils/api';
import { UiText, useUiText } from '@/lib/i18n/uiText';

// The dashboards' chart renderer, loaded only when a document holds a chart.
const SharedChartRenderer = dynamic(() => import('@/components/charts/SharedChartRenderer'), {
  ssr: false,
  loading: () => <div className="h-64 animate-pulse rounded-md bg-muted" />,
});

type ChartResponse = {
  chart?: { title?: string; chartType?: string; chartOptions?: Record<string, unknown>; chartQuery?: Record<string, unknown> };
  data?: unknown;
};

/** A live chart inside a document: the saved chart, run now with the reader's own access. */
export function LiveChartView({ node, selected }: NodeViewProps) {
  const uiText = useUiText();
  const chartId = String(node.attrs.chartId ?? '');
  const caption = (node.attrs.caption as string | null) || null;
  const q = useQuery({
    queryKey: ['doc-live-chart', chartId],
    queryFn: () => fetchApi<ChartResponse>(`chart/${encodeURIComponent(chartId)}/data`),
    enabled: !!chartId,
    staleTime: 60_000,
    retry: 1,
  });
  const chart = q.data?.chart;
  const title = caption || chart?.title || 'Chart';
  return (
    <NodeViewWrapper
      as="figure"
      className={`doc-live-chart my-3 rounded-md border border-neutral-200 bg-white p-2 ${selected ? 'ring-2 ring-primary' : ''}`}
      data-live-chart-id={chartId}
      data-chart-color="light"
      contentEditable={false}
    >
      <div className="doc-live-chart__bar mb-1 flex items-center gap-2 text-xs text-neutral-500" data-print-hide>
        <BarChart3 className="size-3.5" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate"><UiText s="Live chart · updates when the document opens" /></span>
        <Button size="icon-xs" variant="ghost" aria-label={uiText("Refresh chart")} onClick={() => void q.refetch()} disabled={q.isFetching}>
          {q.isFetching ? <Loader2 className="animate-spin" /> : <RefreshCw />}
        </Button>
        <Button asChild size="icon-xs" variant="ghost" aria-label={uiText("Open the chart")}>
          <a href={`/chart-designer?chart=${encodeURIComponent(chartId)}`} target="_blank" rel="noreferrer">
            <ExternalLink />
          </a>
        </Button>
      </div>
      {q.isError ? (
        <p className="m-0 p-6 text-center text-sm text-neutral-500">
          <UiText s="This chart can't be shown: it was removed, or you don't have access to its data." />
        </p>
      ) : (
        <div className="doc-live-chart__plot" style={{ height: 280 }}>
          <SharedChartRenderer
            chartType={chart?.chartType || 'bar'}
            chartData={q.data?.data}
            chartOptions={chart?.chartOptions}
            chartQuery={chart?.chartQuery}
            isLoading={q.isLoading}
            minHeight={260}
            colorMode="light"
          />
        </div>
      )}
      <figcaption className="mt-1 text-center text-xs text-neutral-600">{title}</figcaption>
    </NodeViewWrapper>
  );
}
