'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { Zap } from 'lucide-react';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';

import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

/** AI decisions are a tab of Predictions (/models?tab=decisions); a single decision still opens at /ai-decisions/[id]. */
function ToPredictions() {
  const router = useRouter();
  const params = useSearchParams();
  useEffect(() => {
    const rest = new URLSearchParams(params?.toString() ?? '');
    rest.set('tab', 'decisions');
    router.replace(`/models?${rest.toString()}`);
  }, [params, router]);
  return <PageLoading />;
}

function AIDecisionsCEFallback() {
  const t = useTranslations('ai_decisions');
  return (
    <DashboardPageShell>
      <DashboardPageHeader icon={<Zap aria-hidden />} title={t('title')} />
      <div className="page-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320 }}>
        <UpgradePrompt icon={<Zap aria-hidden />} title={t('ce_title')} description={t('ce_desc')} cta={t('ce_cta')} />
      </div>
    </DashboardPageShell>
  );
}

export default function AIDecisionsPage() {
  if (!isEE) return <AIDecisionsCEFallback />;
  return (
    <Suspense fallback={<PageLoading />}>
      <ToPredictions />
    </Suspense>
  );
}
