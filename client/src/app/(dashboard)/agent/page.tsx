'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';

import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EEAgentPage = dynamic(() => import('@/ee-lazy/AgentPage').then((m) => ({ default: m.AgentPage })), { ssr: false, loading: PageLoading });

function AgentCEFallback() {
  const t = useTranslations('agent');
  return (
    <DashboardPageShell>
      <DashboardPageHeader icon={<AicserAvatar size={22} />} title={t('page_title')} />
      <div className="page-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320 }}>
        <UpgradePrompt icon={<AicserAvatar size={40} />} title={t('ce_title')} description={t('ce_desc')} cta={t('ce_cta')} />
      </div>
    </DashboardPageShell>
  );
}

export default function AgentPage() {
  if (!isEE) return <AgentCEFallback />;
  return <EEAgentPage />;
}
