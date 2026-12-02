'use client';

import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Permission } from '@/hooks/usePermissions';
import { useSearchKnowledge } from '@/hooks/useKnowledge';
import type { RetrievedChunk } from '@/api/knowledge';

/** Passages from PDF tables arrive as markdown-ish text ("|a|b|", "|---|", "<br>", "**x**");
 * show them as plain readable lines. */
export function cleanPassage(text: string): string {
  return String(text || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*\|/gm, '')
    .replace(/\|\s*$/gm, '')
    .replace(/\s*\|\s*/g, '  ·  ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function Passage({ text, more }: { text: string; more: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <p
        className="m-0 whitespace-pre-wrap text-sm"
        style={open ? undefined : { display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
      >
        {text}
      </p>
      <button type="button" className="mt-1 text-sm text-primary" onClick={() => setOpen((value) => !value)}>
        {more}
      </button>
    </div>
  );
}

export interface KnowledgeSearchPanelProps {
  dataSourceId: string | null;
  dataSourceOptions?: { value: string; label: string }[];
  onDataSourceChange?: (id: string) => void;
  showDataSourceSelector?: boolean;
  defaultTopK?: number;
  showRetrievalHint?: boolean;
}

export const KnowledgeSearchPanel: React.FC<KnowledgeSearchPanelProps> = ({
  dataSourceId,
  dataSourceOptions = [],
  onDataSourceChange,
  showDataSourceSelector = false,
  defaultTopK = 5,
  showRetrievalHint = false,
}) => {
  const t = useTranslations('knowledge');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<RetrievedChunk[]>([]);
  // What the last search did: nothing yet, found results / none, or failed (with why).
  const [searchedFor, setSearchedFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { mutateAsync: search, isPending } = useSearchKnowledge();

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed || !dataSourceId) return;

    try {
      const res = await search({
        query: trimmed,
        data_source_id: dataSourceId,
        top_k: defaultTopK,
      });
      setResults(res.results ?? []);
      setError(null);
      setSearchedFor(trimmed);
    } catch (e) {
      // Used to be swallowed: a failed search looked like an endless spinner or "no results".
      setResults([]);
      setSearchedFor(trimmed);
      setError((e as Error)?.message || t('search_failed'));
    }
  };

  const canSearch = !!dataSourceId && query.trim().length > 0;

  return (
    <AicserUi>
      <div>
        {showRetrievalHint ? (
          <div className="mb-4">
            <Alert variant="info" title={t('tab_search_hint')} />
          </div>
        ) : null}
        <div className="flex w-full flex-col gap-3">
          {showDataSourceSelector && dataSourceOptions.length > 0 && (
            <NativeSelect
              className="w-full"
              aria-label={t('select_knowledge_base')}
              value={dataSourceId ?? ''}
              onChange={(e) => onDataSourceChange?.(e.target.value)}
            >
              <NativeSelectOption value="">{t('select_knowledge_base')}</NativeSelectOption>
              {dataSourceOptions.map((option) => (
                <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>
              ))}
            </NativeSelect>
          )}

          <div className="flex w-full items-center gap-2">
            <Input
              placeholder={t('search_placeholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleSearch(); }}
              disabled={!dataSourceId}
            />
            <PermissionGuard permission={Permission.KNOWLEDGE_SEARCH}>
              <Button disabled={isPending || !canSearch} onClick={() => void handleSearch()}>
                {isPending ? <Spinner /> : <Search />}
                {t('search')}
              </Button>
            </PermissionGuard>
          </div>
        </div>

        <div className="mt-4">
          {isPending ? (
            <div className="flex flex-col items-center gap-2 py-6">
              <Spinner />
              <span className="text-sm text-muted-foreground">{t('searching')}</span>
            </div>
          ) : error ? (
            <Alert variant="warning" title={t('search_failed')} action={<Button size="sm" variant="outline" onClick={() => void handleSearch()}>{t('retry')}</Button>}>
              {error}
            </Alert>
          ) : results.length > 0 ? (
            <div className="flex flex-col">
              {results.map((item) => (
                <div key={item.chunk_id} className="border-b py-3">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="font-medium">{item.document_filename ?? t('unknown_document')}</span>
                    <Badge>{Math.round(item.score * 100)}%</Badge>
                  </div>
                  <Passage text={cleanPassage(item.content)} more={t('show_more')} />
                </div>
              ))}
            </div>
          ) : searchedFor ? (
            <Empty description={t('no_results')} />
          ) : null}
        </div>
      </div>
    </AicserUi>
  );
};

export default KnowledgeSearchPanel;
