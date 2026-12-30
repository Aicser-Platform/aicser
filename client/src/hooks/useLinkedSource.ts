import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/utils/api';

/**
 * Several data sources used as one: the id to query them by (the server's linked source). Null for a single source,
 * and until the server has put the set together.
 */
export function useLinkedSource(sourceIds: string[], projectId?: string | null) {
  const several = sourceIds.length > 1;
  const { data, error, isFetching } = useQuery({
    queryKey: ['linked-source', projectId ?? null, [...sourceIds].sort().join(',')],
    queryFn: () =>
      fetchApi<{ data_source_id: string }>('/data/linked-sources', {
        method: 'POST',
        body: JSON.stringify({ data_source_ids: sourceIds, project_id: projectId || undefined }),
      }),
    enabled: several,
    staleTime: 60_000,
    retry: false,
  });
  return {
    linkedId: several ? (data?.data_source_id ?? null) : null,
    error: several && error instanceof Error ? error.message : null,
    linking: several && isFetching && !data,
  };
}

type LinkedTables = Record<string, { source: string; table: string; schema?: string | null }>;

/** What a source's own table is called inside the linked set ("data" of T03_AGRMT.csv → "T03_AGRMT"). */
export function linkedTableName(schema: unknown, sourceId: string, table: string, schemaName?: string): string | null {
  const linked = (schema as { linked_tables?: LinkedTables } | null)?.linked_tables ?? {};
  const bare = (name: string) => name.split('.').pop()!.toLowerCase();
  const own = Object.entries(linked).filter(([, m]) => String(m.source) === String(sourceId));
  const named = own.filter(([, m]) => bare(m.table) === bare(table));
  const exact = named.find(([, m]) => !m.schema || !schemaName || m.schema === schemaName);
  return (exact ?? named[0] ?? (own.length === 1 ? own[0] : undefined))?.[0] ?? null;
}
