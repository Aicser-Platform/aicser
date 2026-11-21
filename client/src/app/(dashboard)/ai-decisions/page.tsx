'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { ThunderboltOutlined } from '@ant-design/icons';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';

import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EEAIDecisionsPage = dynamic(
  () => import('@/ee-lazy/AIDecisionsPage').then((m) => ({ default: m.AIDecisionsPage })),
  { ssr: false, loading: PageLoading }
);

function AIDecisionsCEFallback() {
  const t = useTranslations('ai_decisions');
  return (
    <DashboardPageShell>
      <DashboardPageHeader icon={<ThunderboltOutlined />} title={t('title')} />
      <div className="page-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320 }}>
        <UpgradePrompt icon={<ThunderboltOutlined />} title={t('ce_title')} description={t('ce_desc')} cta={t('ce_cta')} />
      </div>
    </DashboardPageShell>
  );
}

export default function AIDecisionsPage() {
  if (!isEE) return <AIDecisionsCEFallback />;
  return <EEAIDecisionsPage />;
}
