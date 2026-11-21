'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { BellOutlined } from '@ant-design/icons';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';

import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EEAlertsPage = dynamic(
  () => import('@/ee-lazy/AlertsPage').then((m) => ({ default: m.AlertsPage })),
  { ssr: false, loading: PageLoading }
);

function AlertsCEFallback() {
  const t = useTranslations('alerts');
  return (
    <DashboardPageShell maxWidth={900}>
      <DashboardPageHeader icon={<BellOutlined />} title={t('title')} />
      <div className="page-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320 }}>
        <UpgradePrompt icon={<BellOutlined />} title={t('ce_title')} description={t('ce_desc')} cta={t('ce_cta')} />
      </div>
    </DashboardPageShell>
  );
}

export default function AlertsPage() {
  if (!isEE) return <AlertsCEFallback />;
  return <EEAlertsPage />;
}
