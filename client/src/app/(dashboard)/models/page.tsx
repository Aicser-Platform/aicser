'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { FlaskConical } from 'lucide-react';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { isEnterpriseEdition } from '@/utils/appPaths';

const EEModelsPage = dynamic(() => import('@/ee-lazy/ModelsPage').then((m) => ({ default: m.ModelsPage })), { ssr: false, loading: PageLoading });

function ModelsCEFallback() {
  const t = useTranslations('models');
  return (
    <DashboardPageShell className="models-page">
      <DashboardPageHeader icon={<FlaskConical aria-hidden />} title={t('title')} />
      <UpgradePrompt icon={<FlaskConical aria-hidden />} title={t('ce_title')} description={t('ce_desc')} cta={t('ce_cta')} />
    </DashboardPageShell>
  );
}

export default function ModelsRoute() {
  return isEnterpriseEdition() ? <EEModelsPage /> : <ModelsCEFallback />;
}
