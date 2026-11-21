'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { CloudOutlined } from '@ant-design/icons';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EEDrivesPage = dynamic(() => import('@/ee-lazy/DrivesPage').then((m) => ({ default: m.DrivesPage })), { ssr: false, loading: PageLoading });

export default function DrivesRoute() {
  const t = useTranslations('drives');
  if (isEE) return <EEDrivesPage />;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320, padding: 24 }}>
      <UpgradePrompt icon={<CloudOutlined />} title={t('title')} description={t('upgrade')} cta={t('view_plans')} />
    </div>
  );
}
