'use client';

import { useQuery } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { BarChart3, Loader2, Search } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { useProjectStore } from '@/stores/useProjectStore';
import { fetchApi } from '@/utils/api';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export type ChartRow = { id: string; title?: string; chartType?: string };

/** Insert › Chart: one of the project's saved charts, placed live in the document. */
export function InsertChartMenu({ editor }: Readonly<{ editor: Editor }>) {
  return <ChartMenu onPick={(c) => editor.chain().focus().insertContent({ type: 'liveChart', attrs: { chartId: c.id, caption: c.title || null } }).run()} />;
}

/** Finds one of the project's saved charts. */
export function ChartMenu({ onPick }: Readonly<{ onPick: (chart: ChartRow) => void }>) {
  const uiText = useUiText();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const needle = useDeferredValue(q.trim());
  const project = useProjectStore((s) => s.currentProjectId);
  const charts = useQuery({
    queryKey: ['doc-insert-charts', project, needle],
    enabled: open,
    queryFn: () => {
      const qs = new URLSearchParams({ limit: '50' });
      if (project) qs.set('project_id', String(project));
      if (needle) qs.set('q', needle);
      return fetchApi<{ charts?: ChartRow[] }>(`chart?${qs.toString()}`).then((r) => r.charts ?? []);
    },
  });
  const insert = (c: ChartRow) => {
    onPick(c);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={uiText("Chart")} title={uiText("Insert a live chart")}>
          <BarChart3 />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2">
        <div className="relative mb-2">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input autoFocus aria-label={uiText("Find a chart")} placeholder={uiText("Find a chart")} className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {charts.isLoading ? (
          <p className="m-0 flex items-center gap-2 p-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> <UiText s="Loading charts…" />
          </p>
        ) : charts.data?.length ? (
          <ul className="m-0 max-h-72 list-none overflow-y-auto p-0">
            {charts.data.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-sm hover:bg-muted"
                  onClick={() => insert(c)}
                >
                  <BarChart3 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{c.title || 'Untitled chart'}</span>
                  {c.chartType ? <span className="text-xs text-muted-foreground">{c.chartType}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 p-2 text-sm text-muted-foreground">
            {needle ? 'No chart matches.' : 'No saved charts in this project yet. Make one in Charts, or ask Aicser to add one.'}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
