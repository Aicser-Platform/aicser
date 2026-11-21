'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { ClusterOutlined } from '@ant-design/icons';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EEMasterDataPage = dynamic(() => import('@/ee-lazy/MasterDataPage').then((m) => ({ default: m.MasterDataPage })), { ssr: false, loading: PageLoading });

export default function MasterDataRoute() {
  const t = useTranslations('master_data');
  if (isEE) return <EEMasterDataPage />;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320, padding: 24 }}>
      <UpgradePrompt icon={<ClusterOutlined />} title={t('title')} description={t('upgrade')} cta={t('view_plans')} />
    </div>
  );
}
