'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { ApartmentOutlined } from '@ant-design/icons';
import { isEnterpriseEdition } from '@/utils/appPaths';

const EELakeTablesPage = dynamic(() => import('@/ee-lazy/LakeTablesPage').then((m) => ({ default: m.LakeTablesPage })), { ssr: false, loading: PageLoading });

function LakeTablesCEFallback() {
  const t = useTranslations('data_platform');
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320, padding: 24 }}>
      <UpgradePrompt icon={<ApartmentOutlined />} title={t('upgrade_title')} description={t('catalog_upgrade_desc')} cta={t('view_plans')} />
    </div>
  );
}

export default function LakeTablesRoute() {
  return isEnterpriseEdition() ? <EELakeTablesPage /> : <LakeTablesCEFallback />;
}
