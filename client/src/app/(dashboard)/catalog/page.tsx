'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { ApartmentOutlined } from '@ant-design/icons';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EECatalogPage = dynamic(() => import('@/ee-lazy/CatalogPage').then((m) => ({ default: m.CatalogPage })), {
  ssr: false,
  loading: PageLoading,
});

function CatalogCEFallback() {
  const t = useTranslations('data_platform');
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320, padding: 24 }}>
      <UpgradePrompt icon={<ApartmentOutlined />} title={t('upgrade_title')} description={t('catalog_upgrade_desc')} cta={t('view_plans')} />
    </div>
  );
}

export default function CatalogPage() {
  if (!isEE) return <CatalogCEFallback />;
  return <EECatalogPage />;
}
