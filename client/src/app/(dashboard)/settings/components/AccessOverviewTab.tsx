'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Stat } from '@/components/aicser-ui/description-list';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { fetchApi } from '@/utils/api';
import { useProjectStore } from '@/stores/useProjectStore';

type Row = {
  id: string;
  name: string;
  kind: string;
  row_rules: number;
  masked_columns: number;
  grants: number;
  unfiltered_grants: number;
};

type Overview = { sources: Row[]; totals: { sources: number; unprotected: number; row_rules?: number; masked_columns?: number } };

/** Every connection's access rules in one place; each row links to where the rules are edited. */
export function AccessOverviewTab() {
  const t = useTranslations('governance');
  const router = useRouter();
  const projectId = useProjectStore((s) => s.currentProjectId);
  const { data, isLoading } = useQuery({
    queryKey: ['governance', 'overview', projectId ?? null],
    queryFn: () => fetchApi<Overview>(`/api/governance/overview${projectId ? `?project_id=${encodeURIComponent(String(projectId))}` : ''}`),
  });
  const sources = data?.sources ?? [];

  return (
    <AicserUi>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-6">
          <Stat label={t('total_sources')} value={data?.totals.sources ?? 0} />
          <Stat label={t('total_row_rules')} value={data?.totals.row_rules ?? 0} />
          <Stat label={t('total_masked')} value={data?.totals.masked_columns ?? 0} />
          <Stat
            label={t('total_unprotected')}
            value={<span className={data?.totals.unprotected ? 'text-amber-600' : undefined}>{data?.totals.unprotected ?? 0}</span>}
          />
        </div>
        {data?.totals.unprotected ? <Alert variant="warning" title={t('unprotected_alert', { count: data.totals.unprotected })} /> : null}
        {isLoading ? (
          <div className="flex flex-col gap-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('col_connection')}</TableHead>
                <TableHead>{t('col_row_rules')}</TableHead>
                <TableHead>{t('col_masked')}</TableHead>
                <TableHead>{t('col_grants')}</TableHead>
                <TableHead>{t('col_status')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sources.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="whitespace-normal text-center text-muted-foreground">{t('empty')}</TableCell>
                </TableRow>
              ) : sources.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-normal">
                    <span className="block font-medium">{r.name}</span>
                    <span className="block text-xs text-muted-foreground">{r.kind}</span>
                  </TableCell>
                  <TableCell className="tabular-nums">{r.row_rules}</TableCell>
                  <TableCell className="tabular-nums">{r.masked_columns}</TableCell>
                  <TableCell className="tabular-nums">{r.grants}</TableCell>
                  <TableCell>
                    {r.unfiltered_grants && !r.row_rules ? (
                      <Badge variant="warning">{t('status_all_rows', { count: r.unfiltered_grants })}</Badge>
                    ) : r.row_rules || r.masked_columns ? (
                      <Badge variant="secondary" className="bg-green-600/15 text-green-700 dark:text-green-400">{t('status_protected')}</Badge>
                    ) : (
                      <Badge variant="outline">{t('status_owner_only')}</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Button size="sm" variant="outline" onClick={() => router.push(`/data/sources/${encodeURIComponent(r.id)}?tab=access`)}>
                      {t('edit_rules')}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </AicserUi>
  );
}

export default AccessOverviewTab;
