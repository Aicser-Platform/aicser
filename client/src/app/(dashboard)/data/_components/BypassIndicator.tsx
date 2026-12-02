'use client';

import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { listDataSourceAccessGrants } from '@/api/dataSources';
import { dataSourceKeys } from '@/hooks/dataSourceKeys';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { countBypassGrants } from '../sources/[id]/_components/RowAccessSelect';

/**
 * Fleet-wide view of the same per-source bypass check BypassBanner shows on a
 * single data source's detail page: a grant with `query` access and no
 * rls_policy_id runs completely unfiltered. Only ever renders something when
 * there's a gap to flag - a governed source stays quiet.
 */
export const BypassIndicator: React.FC<{ dataSourceId: string }> = ({ dataSourceId }) => {
  const t = useTranslations('data_page');
  const { data: bypassCount, isLoading } = useQuery({
    queryKey: dataSourceKeys.accessGrants(dataSourceId),
    queryFn: () => listDataSourceAccessGrants(dataSourceId),
    select: (res) => countBypassGrants(res.grants),
    staleTime: 60_000,
  });

  if (isLoading) return null;
  if (!bypassCount) return <span className="text-sm text-muted-foreground">–</span>;

  return (
    <AicserUiInline>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex cursor-default">
            <Badge variant="warning">
              <TriangleAlert aria-hidden />
              {t('row_access_bypass_count', { count: bypassCount })}
            </Badge>
          </span>
        </TooltipTrigger>
        <TooltipContent>{t('row_access_bypass_tooltip', { count: bypassCount })}</TooltipContent>
      </Tooltip>
    </AicserUiInline>
  );
};

export default BypassIndicator;
