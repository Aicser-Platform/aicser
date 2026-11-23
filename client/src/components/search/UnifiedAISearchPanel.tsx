'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MessageSquare, Search, X } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import Link from 'next/link';
import { getChatHref } from '@/utils/appPaths';
import { useTranslations } from 'next-intl';
import { KnowledgeSearchPanel } from '@/components/knowledge/KnowledgeSearchPanel';
import { useKnowledgeLibraries } from '@/hooks/useKnowledgeLibraries';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { fetchApi } from '@/utils/api';
import { savedQueriesPath } from '@/utils/savedQueriesPath';

type SavedQueryRow = {
  id: string;
  name: string;
  sql?: string;
  description?: string;
};

type SchemaMatch = {
  table: string;
  column?: string;
  type?: string;
  score: number;
};

function flattenSchema(schema: Record<string, unknown>): SchemaMatch[] {
  const rows: SchemaMatch[] = [];
  const tables = (schema?.tables as Record<string, unknown>) ?? schema;

  for (const [tableName, tableDef] of Object.entries(tables)) {
    if (!tableDef || typeof tableDef !== 'object') continue;
    const def = tableDef as Record<string, unknown>;
    rows.push({ table: tableName, score: 0 });

    const columns = def.columns ?? def.fields;
    if (columns && typeof columns === 'object') {
      for (const [colName, colDef] of Object.entries(columns as Record<string, unknown>)) {
        const col = colDef as Record<string, unknown>;
        rows.push({
          table: tableName,
          column: colName,
          type: String(col?.type ?? col?.data_type ?? ''),
          score: 0,
        });
      }
    }
  }
  return rows;
}

function scoreSchemaMatch(query: string, row: SchemaMatch): number {
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  const hay = [row.table, row.column, row.type].filter(Boolean).join(' ').toLowerCase();
  if (hay.includes(q)) return 1;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (!tokens.length) return 0;
  const hits = tokens.filter((t) => hay.includes(t)).length;
  return hits / tokens.length;
}

export interface UnifiedAISearchPanelProps {
  defaultTab?: 'knowledge' | 'schema' | 'queries';
  defaultLibraryId?: string | null;
}

export const UnifiedAISearchPanel: React.FC<UnifiedAISearchPanelProps> = ({
  defaultTab = 'knowledge',
  defaultLibraryId,
}) => {
  const t = useTranslations('ai_search');
  const orgId = useOrganizationStore((s) => s.currentOrganization?.id);
  const projectId = useProjectStore((s) => s.currentProject?.id);
  const { libraries, isLoading: librariesLoading } = useKnowledgeLibraries(orgId, projectId);

  const [activeTab, setActiveTab] = useState(defaultTab);
  const [globalQuery, setGlobalQuery] = useState('');
  const [selectedLibraryId, setSelectedLibraryId] = useState<string | null>(null);
  const [selectedDataSourceId, setSelectedDataSourceId] = useState<string | null>(null);

  const [savedQueries, setSavedQueries] = useState<SavedQueryRow[]>([]);
  const [queriesLoading, setQueriesLoading] = useState(false);

  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaMatches, setSchemaMatches] = useState<SchemaMatch[]>([]);

  const libraryOptions = useMemo(
    () =>
      libraries.map((lib) => ({
        value: lib.id,
        label: lib.name,
        dataSourceId: lib.data_source_id,
      })),
    [libraries]
  );

  const dataSourceOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const lib of libraries) {
      if (lib.data_source_id && !seen.has(lib.data_source_id)) {
        seen.set(lib.data_source_id, lib.name);
      }
    }
    return Array.from(seen.entries()).map(([value, label]) => ({ value, label }));
  }, [libraries]);

  useEffect(() => {
    if (defaultLibraryId) {
      setSelectedLibraryId(defaultLibraryId);
      const lib = libraries.find((l) => l.id === defaultLibraryId);
      if (lib?.data_source_id) setSelectedDataSourceId(lib.data_source_id);
      return;
    }
    if (!selectedLibraryId && libraryOptions.length) {
      setSelectedLibraryId(libraryOptions[0].value);
      setSelectedDataSourceId(libraryOptions[0].dataSourceId ?? null);
    }
  }, [defaultLibraryId, libraryOptions, libraries, selectedLibraryId]);

  useEffect(() => {
    if (!selectedDataSourceId && dataSourceOptions.length) {
      setSelectedDataSourceId(dataSourceOptions[0].value);
    }
  }, [dataSourceOptions, selectedDataSourceId]);

  useEffect(() => {
    setQueriesLoading(true);
    fetchApi(savedQueriesPath())
      .then((res: { items?: SavedQueryRow[]; saved_queries?: SavedQueryRow[] }) => {
        const list = res?.items || res?.saved_queries || (Array.isArray(res) ? res : []);
        setSavedQueries(list as SavedQueryRow[]);
      })
      .catch(() => setSavedQueries([]))
      .finally(() => setQueriesLoading(false));
  }, [orgId, projectId]);

  const knowledgeDataSourceId = useMemo(() => {
    if (selectedLibraryId) {
      const lib = libraries.find((l) => l.id === selectedLibraryId);
      return lib?.data_source_id ?? selectedDataSourceId;
    }
    return selectedDataSourceId;
  }, [libraries, selectedDataSourceId, selectedLibraryId]);

  const filteredQueries = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return savedQueries;
    return savedQueries.filter((row) => {
      const hay = [row.name, row.description, row.sql].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [globalQuery, savedQueries]);

  const runSchemaSearch = useCallback(async () => {
    const q = globalQuery.trim();
    if (!q || !selectedDataSourceId) {
      setSchemaMatches([]);
      return;
    }
    setSchemaLoading(true);
    try {
      const res = await fetchApi(`data/sources/${selectedDataSourceId}/schema`);
      const schema = (res?.schema ?? res) as Record<string, unknown>;
      const flat = flattenSchema(schema);
      const ranked = flat
        .map((row) => ({ ...row, score: scoreSchemaMatch(q, row) }))
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 40);
      setSchemaMatches(ranked);
    } catch {
      setSchemaMatches([]);
    } finally {
      setSchemaLoading(false);
    }
  }, [globalQuery, selectedDataSourceId]);

  useEffect(() => {
    if (activeTab === 'schema' && globalQuery.trim()) {
      void runSchemaSearch();
    }
  }, [activeTab, globalQuery, runSchemaSearch]);

  const knowledgeSearchOptions = useMemo(
    () =>
      libraryOptions.map((o) => ({
        value: o.dataSourceId ?? o.value,
        label: o.label,
      })),
    [libraryOptions]
  );

  return (
    <AicserUi>
    <div className="flex flex-col gap-4">
        <div>
          <h3 className="m-0 mb-1 text-xl font-medium">{t('title')}</h3>
          <p className="m-0 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <Alert variant="info" title={t('hint')} />

        <Card>
          <CardContent>
          <div className="flex w-full items-center gap-2">
            <div className="relative flex-1">
            <Input
              placeholder={t('search_placeholder')}
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && activeTab === 'schema') void runSchemaSearch();
              }}
            />
            {globalQuery ? (
              <Button variant="ghost" size="icon-sm" className="absolute right-1 top-1" aria-label={t('search')} onClick={() => setGlobalQuery('')}>
                <X />
              </Button>
            ) : null}
            </div>
            {activeTab === 'schema' ? (
              <Button
                disabled={schemaLoading || !globalQuery.trim() || !selectedDataSourceId}
                onClick={() => void runSchemaSearch()}
              >
                {schemaLoading ? <Spinner /> : <Search />}
                {t('search')}
              </Button>
            ) : null}
          </div>
          </CardContent>
        </Card>

        <Tabs value={activeTab} onValueChange={(k) => setActiveTab(k as typeof activeTab)}>
          <TabsList>
            <TabsTrigger value="knowledge">{t('tab_knowledge')}</TabsTrigger>
            <TabsTrigger value="schema">{t('tab_schema')}</TabsTrigger>
            <TabsTrigger value="queries">{t('tab_queries')}</TabsTrigger>
          </TabsList>
          <TabsContent value="knowledge">
              {librariesLoading ? (
                <Spinner />
              ) : (
                <KnowledgeSearchPanel
                  dataSourceId={knowledgeDataSourceId ?? null}
                  dataSourceOptions={knowledgeSearchOptions}
                  showDataSourceSelector={libraryOptions.length > 1}
                  onDataSourceChange={(id) => {
                    setSelectedDataSourceId(id);
                    const lib = libraries.find((l) => l.data_source_id === id);
                    if (lib) setSelectedLibraryId(lib.id);
                  }}
                  showRetrievalHint
                  defaultTopK={8}
                />
              )}
          </TabsContent>
          <TabsContent value="schema">
                <div className="flex flex-col gap-3">
                  <Combobox
                    value={selectedDataSourceId ?? ''}
                    onChange={setSelectedDataSourceId}
                    options={dataSourceOptions}
                    placeholder={librariesLoading ? '…' : t('select_data_source')}
                    className="w-full"
                  />
                  {schemaLoading ? (
                    <div className="flex justify-center py-8">
                      <Spinner />
                    </div>
                  ) : schemaMatches.length ? (
                    <ul className="m-0 flex list-none flex-col gap-3 p-0">
                      {schemaMatches.map((item) => (
                        <li key={`${item.table}.${item.column ?? ''}`} className="border-b pb-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{item.table}</span>
                            {item.column ? (
                              <>
                                <span className="text-muted-foreground">.</span>
                                <code className="font-mono text-sm">{item.column}</code>
                              </>
                            ) : null}
                            {item.type ? <Badge variant="outline">{item.type}</Badge> : null}
                          </div>
                          {globalQuery.trim() ? (
                            <div className="mt-2">
                              <Button variant="outline" size="sm" asChild>
                                <Link href={getChatHref({ prompt: `Describe the ${item.table}${item.column ? `.${item.column}` : ''} column and how it relates to our business` })}>
                                  <MessageSquare />
                                  {t('ask_in_chat')}
                                </Link>
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : globalQuery.trim() ? (
                    <Empty description={t('no_schema_results')} />
                  ) : (
                    <Empty description={t('schema_prompt')} />
                  )}
                </div>
          </TabsContent>
          <TabsContent value="queries">
              {queriesLoading ? (
                <Spinner />
              ) : filteredQueries.length ? (
                <ul className="m-0 flex list-none flex-col gap-3 p-0">
                  {filteredQueries.map((item) => (
                    <li key={item.id} className="border-b pb-3">
                      <div className="font-medium">{item.name}</div>
                      <p className="m-0 mt-1 line-clamp-2 font-mono text-sm text-muted-foreground">{item.sql || item.description}</p>
                      <div className="mt-2 flex gap-3">
                        <Link href={`/query-editor?saved_query_id=${encodeURIComponent(item.id)}`}>{t('open_in_editor')}</Link>
                        <Link href={getChatHref({ prompt: `Run and explain saved query "${item.name}":\n${item.sql ?? ''}` })}>{t('ask_in_chat')}</Link>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty description={t('no_query_results')} />
              )}
          </TabsContent>
        </Tabs>
    </div>
    </AicserUi>
  );
};

export default UnifiedAISearchPanel;
