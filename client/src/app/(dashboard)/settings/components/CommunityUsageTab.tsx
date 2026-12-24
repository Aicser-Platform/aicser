'use client';

import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Progress } from '@/components/aicser-ui/progress';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { fetchApi } from '@/utils/api';
import { isEnterpriseEdition } from '@/utils/appPaths';
import type { TabComponentProps } from '@/app/(dashboard)/settings/page';
import { useDataSources } from '@/hooks/useDataSources';

type CeUsageResponse = {
  success?: boolean;
  usage?: {
    edition?: string;
    ai_usage_policy?: string;
    data_sources_count?: { used: number; limit: number; unlimited: boolean };
    projects_count?: { used: number; limit: number; unlimited: boolean };
  };
};

/** CE footprint + BYOK policy (no managed AI credits). */
export const CommunityUsageTab: React.FC<TabComponentProps> = () => {
  const t = useTranslations('usage_analytics');
  const { dataSources } = useDataSources(null, { allProjects: true });
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<CeUsageResponse['usage'] | null>(null);

  useEffect(() => {
    if (!isEnterpriseEdition()) {
      setLoading(false);
      return;
    }
    let alive = true;
    fetchApi('/api/billing/usage')
      .then((res: CeUsageResponse) => {
        if (alive) setUsage(res?.usage ?? null);
      })
      .catch(() => {
        if (alive) setUsage(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const dsUsed = usage?.data_sources_count?.used ?? dataSources?.length ?? 0;
  const dsLimit = usage?.data_sources_count?.limit ?? -1;
  const dsUnlimited = (usage?.data_sources_count?.unlimited ?? false) || dsLimit < 0;
  const percent = dsUnlimited || dsLimit < 0 ? 0 : Math.min(100, Math.round((dsUsed / dsLimit) * 100));

  return (
    <AicserUi>
      <Card>
        <CardContent className="flex flex-col gap-4">
          <Alert variant="info" title={t('surface_ce_self_host_title')}>
            {t('ce_byok_desc')}
          </Alert>
          {loading ? (
            <div className="flex flex-col gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>
          ) : (
            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <h3 className="m-0 text-sm font-medium">{t('ce_footprint_title')}</h3>
                <p className="m-0 text-sm text-muted-foreground">{t('ce_footprint_desc')}</p>
              </div>
              <div className="flex flex-col gap-2">
                <span className="text-sm text-muted-foreground">{t('metric_data_sources')}</span>
                {dsUnlimited ? null : <Progress value={Number.isFinite(percent) ? percent : 0} />}
                <span className="text-sm tabular-nums">{dsUnlimited ? `${dsUsed} / ∞` : `${dsUsed} / ${dsLimit}`}</span>
              </div>
              <p className="m-0 text-xs text-muted-foreground">
                {t('ce_llm_hint')}{' '}
                <Link href="/settings?tab=ai-providers" className="underline">{t('ce_api_keys_link')}</Link>
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </AicserUi>
  );
};

export default CommunityUsageTab;
