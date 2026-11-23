'use client';

import React, { useMemo, useState } from 'react';
import { Database, Search, Table2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDataSourceSchema } from '@/hooks/useDataSources';
import type { ResultInfo } from './NotebookCell';
import { tableName } from './sqlCompletion';
import type { OutlineItem } from '../utils/notebookOutline';
import { scrollToCell } from '../utils/notebookOutline';
import { NotebookRunbookPanel } from './NotebookRunbookPanel';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

function quoted(name: string): string {
  return /^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

type SchemaNode = {
  key: string;
  title: React.ReactNode;
  children?: Array<{ key: string; title: React.ReactNode }>;
};

/**
 * What there is to work with: the tables and columns of a data source, and the results this
 * notebook has made. Clicking a name types it into the cell being edited.
 */
export function DataSidebar({
  dataSources, sourceId, onSourceChange, results, onInsert, onClose, outline = [],
  notebookId, rowPreviewLimit = 200, dataSourceName, onOpenHistory, onOpenSchedule,
}: {
  dataSources: Array<{ value: string; label: string }>;
  sourceId: string | null;
  onSourceChange: (id: string) => void;
  results: ResultInfo[];
  onInsert: (text: string, kind: 'table' | 'column' | 'result') => void;
  onClose: () => void;
  outline?: OutlineItem[];
  notebookId?: string;
  rowPreviewLimit?: number;
  dataSourceName?: string | null;
  onOpenHistory?: () => void;
  onOpenSchedule?: () => void;
}) {
  const t = useTranslations('notebooks');
  const { schema, isLoading } = useDataSourceSchema(sourceId);
  const [filter, setFilter] = useState('');

  const tree: SchemaNode[] = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (schema?.tables ?? [])
      .map((tb) => {
        const full = tableName(tb);
        const cols = (tb.columns ?? []).filter((c) => !q || full.toLowerCase().includes(q) || c.name.toLowerCase().includes(q));
        if (q && !cols.length && !full.toLowerCase().includes(q)) return null;
        return {
          key: `t:${full}`,
          title: (
            <span className="nb-side__node">
              <span>{full}</span>
              {tb.rowCount != null ? <span className="nb-side__meta text-muted-foreground">{tb.rowCount.toLocaleString()}</span> : null}
            </span>
          ),
          children: cols.map((c) => ({
            key: `c:${full}:${c.name}`,
            title: (
              <span className="nb-side__node">
                <span>{c.name}</span>
                <span className="nb-side__meta text-muted-foreground">{c.type?.toLowerCase()}</span>
              </span>
            ),
          })),
        };
      })
      .filter(Boolean) as SchemaNode[];
  }, [schema, filter]);

  const insertKey = (key: string) => {
    if (key.startsWith('t:')) onInsert(key.slice(2).split('.').map(quoted).join('.'), 'table');
    else if (key.startsWith('c:')) onInsert(quoted(key.slice(key.lastIndexOf(':') + 1)), 'column');
  };

  const sourceLabel = dataSources.find((d) => d.value === sourceId)?.label;

  return (
    <AicserUi>
      <aside className="nb-side" aria-label={t('sidebar')}>
        <Tabs defaultValue="data">
          <div className="flex items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="data">{t('side_data')}</TabsTrigger>
              <TabsTrigger value="outline">{t('side_outline')}</TabsTrigger>
              {notebookId && onOpenHistory && onOpenSchedule ? <TabsTrigger value="runbook">{t('side_runbook')}</TabsTrigger> : null}
              <TabsTrigger value="results">{t('side_results', { n: results.length })}</TabsTrigger>
            </TabsList>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label={t('hide_sidebar')} onClick={onClose}><X /></Button>
              </TooltipTrigger>
              <TooltipContent>{t('hide_sidebar')}</TooltipContent>
            </Tooltip>
          </div>
          <TabsContent value="data">
            <div className="nb-side__body">
              <Combobox
                className="w-full"
                size="sm"
                value={sourceId}
                options={dataSources}
                placeholder={sourceId && !sourceLabel ? t('data_unavailable') : t('choose_data')}
                aria-label={t('choose_data')}
                onChange={onSourceChange}
              />
              {sourceId ? (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input className="h-7 pl-7" placeholder={t('side_filter')} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('side_filter')} />
                </div>
              ) : null}
              {!sourceId ? (
                <p className="nb-side__hint m-0 text-sm text-muted-foreground">{t('side_pick_source')}</p>
              ) : isLoading ? (
                <Spinner />
              ) : tree.length ? (
                <>
                  <p className="nb-side__hint m-0 flex items-center gap-1 text-sm text-muted-foreground"><Database className="size-3.5" />{t('side_click_to_insert')}</p>
                  <ul className="m-0 list-none p-0">
                    {tree.map((node) => (
                      <li key={node.key}>
                        <button type="button" className="flex w-full items-center gap-1 text-left" onClick={() => insertKey(node.key)}>
                          <Table2 className="size-3.5 shrink-0" />
                          {node.title}
                        </button>
                        {node.children?.length ? (
                          <ul className="m-0 list-none pl-5">
                            {node.children.map((child) => (
                              <li key={child.key}>
                                <button type="button" className="w-full text-left" onClick={() => insertKey(child.key)}>{child.title}</button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <Empty description={t('side_no_tables')} />
              )}
            </div>
          </TabsContent>
          <TabsContent value="outline">
            <div className="nb-side__body">
              {outline.length ? (
                <ul className="nb-side__outline">
                  {outline.map((item) => (
                    <li key={item.id} className={`nb-side__outline-item nb-side__outline-item--l${item.level}`}>
                      <button type="button" className="nb-side__outline-link" onClick={() => scrollToCell(item.cellId)}>
                        {item.title}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="nb-side__hint m-0 text-sm text-muted-foreground">{t('side_outline_empty')}</p>
              )}
            </div>
          </TabsContent>
          {notebookId && onOpenHistory && onOpenSchedule ? (
            <TabsContent value="runbook">
              <NotebookRunbookPanel
                notebookId={notebookId}
                dataSourceId={sourceId}
                dataSourceName={dataSourceName}
                rowPreviewLimit={rowPreviewLimit}
                onOpenHistory={onOpenHistory}
                onOpenSchedule={onOpenSchedule}
              />
            </TabsContent>
          ) : null}
          <TabsContent value="results">
            <div className="nb-side__body">
              {results.length ? (
                <>
                  <p className="nb-side__hint m-0 text-sm text-muted-foreground">{t('side_results_help')}</p>
                  <ul className="nb-side__results">
                    {results.map((r) => (
                      <li key={r.name}>
                        <button type="button" onClick={() => onInsert(r.name, 'result')} className="nb-side__result">
                          <strong>{r.name}</strong>
                          <span className="nb-side__meta text-muted-foreground">
                            {r.rows != null ? t('side_shape', { rows: r.rows, cols: r.columns.length }) : t('side_cols', { cols: r.columns.length })}
                          </span>
                        </button>
                        <p className="nb-side__cols m-0 truncate text-sm text-muted-foreground" title={r.columns.join(', ')}>{r.columns.join(', ')}</p>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="nb-side__hint m-0 text-sm text-muted-foreground">{t('side_no_results')}</p>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </aside>
    </AicserUi>
  );
}
