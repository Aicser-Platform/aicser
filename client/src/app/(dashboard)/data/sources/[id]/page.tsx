'use client';

export const dynamic = 'force-dynamic';

import React from 'react';
import nextDynamic from 'next/dynamic';
import { DashboardPageLoading } from '@/components/layout/DashboardPageShell';
import { SourcePrepPage } from '@/components/prep/SourcePrepPage';
import { ArrowLeft } from 'lucide-react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ApiError } from '@/utils/api';
import { useDataSource, useDataSourceAccessGrants } from '@/hooks/useDataSources';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import DataSourceOverviewTab from './_components/DataSourceOverviewTab';
import DataSourceSchemaTab from './_components/DataSourceSchemaTab';
import DataSourceAccessTab from './_components/DataSourceAccessTab';
import { isModelEligibleDataSource } from '@/components/data/modelEligible';
import BypassBanner from './_components/BypassBanner';
import { LakehouseComputeSourceNotice } from '@/components/data/LakehouseComputeSourceNotice';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import styles from './DataSourceDetailPage.module.css';
import {
  parseAccessSubParam,
  parseSemanticSectionParam,
  parseTabParam,
  type AccessSubTab,
  type SemanticLayerSection,
} from './_components/tabParam';

const SemanticStudio = isEnterpriseEdition
  ? nextDynamic(() => import('@/ee-lazy/SemanticStudio').then((m) => m.SemanticStudio), { ssr: false, loading: () => <DashboardPageLoading /> })
  : null;

const DataSourceDetailFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className={styles.root}>
    <div className={styles.scroller}>
      <div className={styles.content}>{children}</div>
    </div>
  </div>
);

export default function DataSourceDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations('data_source_detail');
  const dataSourceId = String(params?.id || '');
  const { dataSource, isLoading, error } = useDataSource(dataSourceId);
  const modelEligible = isModelEligibleDataSource(dataSource?.type);
  // Lake tables and clean copies are outputs: they are prepared at their source.
  const canPrepare = Boolean(dataSource) && dataSource?.type !== 'warehouse';
  // Surfaced on Overview too — a bypass is a source-wide condition, not a tab-local one.
  const { grants } = useDataSourceAccessGrants(dataSourceId, isEnterpriseEdition);

  const tabRaw = searchParams?.get('tab') ?? null;
  const activeTab = parseTabParam(tabRaw);
  const accessSub = parseAccessSubParam(tabRaw, searchParams?.get('access') ?? null);
  const semanticSection = parseSemanticSectionParam(searchParams?.get('section') ?? null);

  const handleTabChange = (key: string) => {
    const next = new URLSearchParams({ tab: key });
    if (key === 'semantic' && semanticSection) {
      next.set('section', semanticSection);
    }
    if (key === 'access') {
      next.set('access', accessSub);
    }
    router.replace(`/data/sources/${dataSourceId}?${next.toString()}`, { scroll: false });
  };

  const handleAccessSubChange = (sub: AccessSubTab) => {
    const next = new URLSearchParams({ tab: 'access', access: sub });
    router.replace(`/data/sources/${dataSourceId}?${next.toString()}`, { scroll: false });
  };

  const handleSemanticSectionChange = (section: SemanticLayerSection) => {
    const next = new URLSearchParams({ tab: 'semantic', section });
    router.replace(`/data/sources/${dataSourceId}?${next.toString()}`, { scroll: false });
  };

  if (!isLoading && (error || !dataSource)) {
    return (
      <DataSourceDetailFrame>
        <AicserUi>
          <div className={styles.emptyState}>
            <Empty
              title={error instanceof ApiError && error.status === 403 ? t('no_access') : t('not_found')}
              action={
                <Button variant="outline" onClick={() => router.push('/data')}>
                  <ArrowLeft />
                  {t('back_to_data')}
                </Button>
              }
            />
          </div>
        </AicserUi>
      </DataSourceDetailFrame>
    );
  }

  return (
    <DataSourceDetailFrame>
      <AicserUi>
        <header className={styles.header}>
          <div className={styles.headerTop}>
            <h2 className={styles.title}>{dataSource?.name || dataSourceId}</h2>
            <Button variant="ghost" onClick={() => router.push('/data')}>
              <ArrowLeft />
              {t('back_to_data')}
            </Button>
          </div>
          {activeTab !== 'semantic' ? (
            <p className={`${styles.description} text-muted-foreground`}>
              {dataSource?.description || (dataSource?.type ? t(`overview_type_${dataSource.type}` as never) : '')}
            </p>
          ) : null}
        </header>
        <div className={styles.body}>
          <Tabs value={activeTab} onValueChange={handleTabChange} className={styles.tabs}>
            <TabsList variant="line">
              <TabsTrigger value="overview">{t('tab_overview')}</TabsTrigger>
              <TabsTrigger value="schema">{t('tab_schema')}</TabsTrigger>
              {/* Cleaning a source happens on the source itself: no second list of connections in Prepare. */}
              {canPrepare ? <TabsTrigger value="prepare">{t('tab_prepare')}</TabsTrigger> : null}
              {isEnterpriseEdition && SemanticStudio && modelEligible ? (
                <TabsTrigger value="semantic">{t('tab_semantic')}</TabsTrigger>
              ) : null}
              <TabsTrigger value="access">{t('tab_access')}</TabsTrigger>
            </TabsList>
            <TabsContent value="overview">
              <div className={styles.tabPanel}>
                <DataSourceOverviewTab
                  dataSource={dataSource ?? null}
                  banner={
                    <>
                      <BypassBanner grants={grants} onOpenAccess={() => handleTabChange('access')} />
                      <LakehouseComputeSourceNotice
                        dataSource={dataSource ?? null}
                        tableCount={
                          Array.isArray((dataSource?.schema as { tables?: unknown[] } | null)?.tables)
                            ? (dataSource!.schema as { tables: unknown[] }).tables.length
                            : 0
                        }
                      />
                    </>
                  }
                />
              </div>
            </TabsContent>
            <TabsContent value="schema">
              <div className={styles.tabPanel}>
                <DataSourceSchemaTab dataSourceId={dataSourceId} />
              </div>
            </TabsContent>
            {canPrepare ? (
              <TabsContent value="prepare">
                <div className={styles.tabPanel}>
                  <SourcePrepPage sourceId={dataSourceId} embedded />
                </div>
              </TabsContent>
            ) : null}
            {isEnterpriseEdition && SemanticStudio && modelEligible ? (
              <TabsContent value="semantic">
                <div className={styles.tabPanel}>
                  <SemanticStudio
                    dataSourceId={dataSourceId}
                    dataSourceName={dataSource?.name}
                    embedded
                    initialSection={semanticSection}
                    onStudioSectionChange={handleSemanticSectionChange}
                    onRequestSchemaTab={() =>
                      router.replace(`/data/sources/${dataSourceId}?tab=schema`, { scroll: false })
                    }
                  />
                </div>
              </TabsContent>
            ) : null}
            <TabsContent value="access">
              <div className={styles.tabPanel}>
                <DataSourceAccessTab
                  dataSourceId={dataSourceId}
                  active={activeTab === 'access'}
                  subTab={accessSub}
                  onSubTabChange={handleAccessSubChange}
                />
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </AicserUi>
    </DataSourceDetailFrame>
  );
}
