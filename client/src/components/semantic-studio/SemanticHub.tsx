// Semantic models list (web SemanticLayerHub, written for desktop on `api/semantic/project-summary`): one row per
// connection that can hold a model, with its counts and next step. Not on desktop yet: business domains, the
// organization calendar, the connect-model-visualize wizard.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@/lib/desktop/router';
import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { projectSummary } from '@/api/semanticStudio';
import { AskAicserSheet } from '@/components/agent-panel/AskAicserSheet';
import { DataTable } from '@/components/aicser-ui/data-table';
import type { DataTableColumn } from '@/components/aicser-ui/data-table';
import { PageTitle, QueryState } from '@/components/aicser-ui/page';
import { Tag, type Tone } from '@/components/prep/controls';
import { useDataSources } from '@/lib/desktop/dataSources';
import { useWorkspace } from '@/lib/desktop/workspace';
import {
  isModelEligible,
  isSingleTableSource,
  readinessOf,
  sectionFor,
  type SemanticReadiness,
} from '@/lib/semantic/readiness';

const READINESS_TONE: Record<SemanticReadiness, Tone> = {
  needs_relationships: 'warn',
  needs_metrics: 'warn',
  needs_certification: 'info',
  ready: 'good',
};

interface Row {
  id: string;
  name: string;
  type: string;
  metrics: number;
  dimensions: number;
  joins: number;
  readiness: SemanticReadiness;
}

/** Connections of the selected project that can hold a semantic model, with how far each model is. */
/** `embedded`: the Metrics view of Catalog, under Catalog's own title. */
export function SemanticHub({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useTranslations('semantic_layer_hub');
  const { project } = useWorkspace();
  const projectId = project?.id ?? null;
  const sources = useDataSources(projectId);
  const summary = useQuery({
    queryKey: ['semantic', 'summary', projectId],
    queryFn: () => projectSummary(projectId ?? ''),
    enabled: projectId !== null,
  });

  const rows = useMemo<Row[]>(() => {
    const counts = new Map((summary.data ?? []).map((s) => [s.data_source_id, s]));
    return (sources.data ?? [])
      .filter((s) => isModelEligible(s.type))
      .map((s) => {
        const c = counts.get(s.id);
        const ov = {
          metric_count: c?.metric_count ?? 0,
          join_count: c?.join_count ?? 0,
          certified_metric_count: c?.certified_metric_count ?? 0,
        };
        return {
          id: s.id,
          name: s.name || s.id,
          type: s.db_type || s.type || '',
          metrics: ov.metric_count,
          dimensions: c?.dimension_count ?? 0,
          joins: ov.join_count,
          readiness: readinessOf(ov, isSingleTableSource(s.type)),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [sources.data, summary.data]);

  const columns = useMemo<DataTableColumn<Row>[]>(
    () => [
      {
        id: 'name',
        header: t('col_source'),
        cell: ({ row }) => (
          <Link
            to="/semantic-layer/sources/$sourceId"
            params={{ sourceId: row.original.id }}
            search={{ section: sectionFor(row.original.readiness) }}
            className="font-medium text-primary-active hover:underline"
          >
            {row.original.name}
          </Link>
        ),
      },
      { id: 'type', header: t('col_kind'), cell: ({ row }) => <span className="text-muted-foreground">{row.original.type}</span> },
      { id: 'metrics', header: t('col_metrics'), cell: ({ row }) => row.original.metrics },
      { id: 'dimensions', header: t('col_dimensions'), cell: ({ row }) => row.original.dimensions },
      { id: 'joins', header: t('col_joins'), cell: ({ row }) => row.original.joins },
      {
        id: 'readiness',
        header: t('col_readiness'),
        cell: ({ row }) => (
          <Tag tone={READINESS_TONE[row.original.readiness]}>{t(`readiness_${row.original.readiness}`)}</Tag>
        ),
      },
    ],
    [t],
  );

  return (
    <div className="flex flex-col gap-6">
      {embedded ? null : (
        <PageTitle
          title={t('title')}
          description={t('subtitle')}
          actions={
            projectId ? (
              <AskAicserSheet
                surface={{ kind: 'semantic', id: `project:${projectId}`, title: t('title') }}
                getContext={() => ({
                  where: 'the list of models, one per connection',
                  background: rows
                    .map((r) => `- ${r.name} (connection id ${r.id}): ${r.metrics} metrics, ${r.dimensions} dimensions, ${r.joins} joins, ${r.readiness.replace(/_/g, ' ')}`)
                    .join('\n'),
                })}
                onChanged={() => void summary.refetch()}
              />
            ) : undefined
          }
        />
      )}
      {!projectId ? (
        <p className="text-sm text-muted-foreground">{t('pick_project')}</p>
      ) : (
        <QueryState query={summary} feature={t('title')}>
          {rows.length ? (
            <div className="rounded-xl border bg-card">
              <DataTable columns={columns} data={rows} />
            </div>
          ) : (
            <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
              {sources.data?.length ? t('empty_ineligible') : t('empty')}
            </p>
          )}
        </QueryState>
      )}
    </div>
  );
}
