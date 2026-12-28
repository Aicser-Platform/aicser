'use client';

import React from 'react';
import { FlaskConical, Waypoints, Zap } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { DataSource } from '@/stores/useDataSourceStore';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import { workbookIdFromDataSource } from '@/utils/workbookDataSource';
import { semanticLayerStudioHref } from './tabParam';
import { isModelEligibleDataSource } from '@/components/data/modelEligible';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { DescriptionList } from '@/components/aicser-ui/description-list';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { DataUnderstandingCard } from '@/components/data/understanding/DataUnderstandingCard';
import { DataSourceRefreshCard } from '@/components/data/refresh/DataSourceRefreshCard';

const formatBytes = (size?: number): string | null => {
  if (!size) return null;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

/** "3 days ago" — the exact timestamp stays in the tooltip. */
function relativeTime(iso: string | undefined, locale: string): { label: string; exact: string } | null {
  if (!iso) return null;
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return null;
  const seconds = Math.round((when.getTime() - Date.now()) / 1000);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ];
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const exact = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(when);
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return { label: rtf.format(Math.round(seconds / size), unit), exact };
  }
  return { label: rtf.format(0, 'minute'), exact };
}

/** Tables and total rows from the schema already loaded for the source (row counts are the
 * catalogue's, not a live COUNT). */
function schemaTotals(schema: DataSource['schema']): { tables: number; rows: number | null } {
  const tables = Array.isArray((schema as { tables?: unknown[] } | null)?.tables)
    ? ((schema as { tables: Array<{ rowCount?: number; row_count?: number }> }).tables)
    : [];
  let rows: number | null = null;
  for (const tb of tables) {
    const n = tb.rowCount ?? tb.row_count;
    if (typeof n === 'number') rows = (rows ?? 0) + n;
  }
  return { tables: tables.length, rows };
}

const DB_NAMES: Record<string, string> = {
  postgresql: 'PostgreSQL',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  mssql: 'SQL Server',
  sqlserver: 'SQL Server',
  snowflake: 'Snowflake',
  bigquery: 'BigQuery',
  redshift: 'Redshift',
  clickhouse: 'ClickHouse',
  oracle: 'Oracle',
  duckdb: 'DuckDB',
  sqlite: 'SQLite',
};

export const DataSourceOverviewTab: React.FC<{
  dataSource: DataSource | null;
  banner?: React.ReactNode;
}> = ({ dataSource, banner }) => {
  const t = useTranslations('data_source_detail');
  const locale = useLocale();
  const router = useRouter();
  const workbookId = dataSource ? workbookIdFromDataSource(dataSource) : null;

  // Plain type: engine name for databases, what it is for everything else (never an enum).
  const type = dataSource?.type;
  const dbName = dataSource?.db_type ? DB_NAMES[dataSource.db_type.toLowerCase()] ?? dataSource.db_type : null;
  const typeLabel =
    type === 'database' || type === 'warehouse'
      ? dbName || t(`overview_type_${type}` as never)
      : type
        ? t(`overview_type_${type}` as never)
        : '—';

  // Files, samples and document libraries have no connection to check: they're ready once
  // loaded. Databases report their last connection test; unknown means "not checked yet".
  const connectionless = type === 'file' || type === 'sample_duckdb' || type === 'knowledge_base' || type === 'google_sheets';
  const statusKey = connectionless
    ? 'ready'
    : dataSource?.connection_status === 'connected'
      ? 'connected'
      : dataSource?.connection_status === 'failed'
        ? 'failed'
        : 'unchecked';

  const totals = schemaTotals(dataSource?.schema);
  const rows = dataSource?.row_count ?? totals.rows;
  const size = formatBytes(dataSource?.size);
  const updated = relativeTime(dataSource?.updated_at || dataSource?.created_at, locale);

  const items = [
    { key: 'type', label: t('overview_type'), value: typeLabel },
    {
      key: 'status',
      label: t('overview_status'),
      value: (
        <Badge variant={statusKey === 'failed' ? 'destructive' : statusKey === 'unchecked' ? 'outline' : 'default'}>
          {t(`overview_status_${statusKey}` as never)}
        </Badge>
      ),
    },
    { key: 'tables', label: t('overview_tables'), value: totals.tables > 0 ? totals.tables.toLocaleString(locale) : '—' },
    { key: 'rows', label: t('overview_rows'), value: typeof rows === 'number' ? rows.toLocaleString(locale) : '—' },
    ...(size ? [{ key: 'size', label: t('overview_size'), value: size }] : []),
    {
      key: 'updated',
      label: t('overview_updated'),
      value: updated ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span>{updated.label}</span>
          </TooltipTrigger>
          <TooltipContent>{updated.exact}</TooltipContent>
        </Tooltip>
      ) : (
        '—'
      ),
    },
  ];

  return (
    <AicserUi>
      {banner}
      {(workbookId || (isEnterpriseEdition && dataSource?.id)) ? (
        <div className="mb-3 flex flex-wrap gap-2">
          {workbookId ? (
            <Button size="sm" variant="outline" onClick={() => router.push(`/sheets/${workbookId}`)}>
              {t('overview_open_sheet')}
            </Button>
          ) : null}
          {isEnterpriseEdition && dataSource?.id && isModelEligibleDataSource(dataSource.type) ? (
            <Button size="sm" variant="outline" onClick={() => router.push(semanticLayerStudioHref(dataSource.id))}>
              <Waypoints />
              {t('overview_open_semantic')}
            </Button>
          ) : null}
          {isEnterpriseEdition && dataSource?.id ? (
            <>
              <Button size="sm" variant="outline" onClick={() => router.push(`/models?new=1&source=${encodeURIComponent(dataSource.id)}`)}>
                <FlaskConical />
                {t('overview_predict')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => router.push(`/ai-decisions?new=1&source=${encodeURIComponent(dataSource.id)}`)}>
                <Zap />
                {t('overview_decide')}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      <Card className="page-section-card">
        <CardContent>
          <DescriptionList items={items} columns={2} />
        </CardContent>
      </Card>
      {dataSource?.id && type !== 'knowledge_base' ? (
        <div className="mt-3">
          <DataSourceRefreshCard dataSourceId={dataSource.id} />
        </div>
      ) : null}
      {dataSource?.id && type !== 'knowledge_base' ? (
        <div className="mt-3">
          <DataUnderstandingCard
            dataSourceId={dataSource.id}
            onOpenMetrics={isEnterpriseEdition && isModelEligibleDataSource(dataSource.type)
              ? () => router.push(semanticLayerStudioHref(dataSource.id))
              : undefined}
          />
        </div>
      ) : null}
    </AicserUi>
  );
};

export default DataSourceOverviewTab;
