'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { NodeIndexOutlined } from '@ant-design/icons';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EENewPipelinePage = dynamic(() => import('@/ee-lazy/NewPipelinePage').then((m) => ({ default: m.NewPipelinePage })), {
  ssr: false,
  loading: PageLoading,
});

function NewPipelineCEFallback() {
  const t = useTranslations('data_platform');
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320, padding: 24 }}>
      <UpgradePrompt icon={<NodeIndexOutlined />} title={t('upgrade_title')} description={t('pipeline_upgrade_desc')} cta={t('view_plans')} />
    </div>
  );
}

export default function NewPipelinePage() {
  if (!isEE) return <NewPipelineCEFallback />;
  return <EENewPipelinePage />;
}
