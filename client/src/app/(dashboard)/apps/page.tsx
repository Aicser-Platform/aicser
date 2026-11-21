'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { AppstoreOutlined } from '@ant-design/icons';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EEAppsPage = dynamic(() => import('@/ee-lazy/AppsPage').then((m) => ({ default: m.AppsPage })), { ssr: false, loading: PageLoading });

export default function AppsRoute() {
  const t = useTranslations('apps');
  if (isEE) return <EEAppsPage />;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320, padding: 24 }}>
      <UpgradePrompt icon={<AppstoreOutlined />} title={t('title')} description={t('upgrade')} cta={t('view_plans')} />
    </div>
  );
}
