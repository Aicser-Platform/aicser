'use client';

import React, { useCallback, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { fetchApi } from '@/utils/api';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import type { DataSource } from '@/stores/useDataSourceStore';
import { isLakehouseComputeDataSource, lakehouseWarehouseIdFromSource } from '@/utils/lakehouseComputeSource';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Spinner } from '@/components/aicser-ui/spinner';

export function LakehouseComputeSourceNotice({
  dataSource,
  tableCount,
  onSchemaRefresh,
  variant = 'banner',
}: {
  dataSource: DataSource | null | undefined;
  tableCount?: number;
  onSchemaRefresh?: () => void;
  variant?: 'banner' | 'empty';
}) {
  const t = useTranslations('lakehouse_compute_source');
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);

  const empty = (tableCount ?? 0) === 0;
  const warehouseId = lakehouseWarehouseIdFromSource(dataSource);

  const refreshSchema = useCallback(async () => {
    if (!isEnterpriseEdition || !warehouseId) {
      onSchemaRefresh?.();
      return;
    }
    setRefreshing(true);
    try {
      await fetchApi(`/api/warehouse/warehouses/${encodeURIComponent(warehouseId)}/refresh`, { method: 'POST' });
      onSchemaRefresh?.();
    } finally {
      setRefreshing(false);
    }
  }, [onSchemaRefresh, warehouseId]);

  if (!isLakehouseComputeDataSource(dataSource)) return null;
  if (variant === 'empty' && !empty) return null;

  return (
    <AicserUi>
      <Alert
        variant={empty ? 'warning' : 'info'}
        className="mb-4"
        title={empty ? t('empty_title') : t('info_title')}
      >
        <div className="flex flex-col gap-2">
          <span>{empty ? t('empty_desc') : t('info_desc')}</span>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => router.push('/prepare?tab=pipelines')}>{t('open_pipelines')}</Button>
            <Button size="sm" variant="outline" onClick={() => router.push('/lakehouse?tab=tables')}>{t('view_gold_tables')}</Button>
            <Button size="sm" variant="outline" onClick={() => router.push('/lakehouse?tab=compute')}>{t('manage_compute')}</Button>
            {isEnterpriseEdition && warehouseId ? (
              <Button size="sm" variant="outline" disabled={refreshing} onClick={() => void refreshSchema()}>
                {refreshing ? <Spinner /> : <RefreshCw />}
                {t('sync_schema')}
              </Button>
            ) : null}
          </div>
        </div>
      </Alert>
    </AicserUi>
  );
}
