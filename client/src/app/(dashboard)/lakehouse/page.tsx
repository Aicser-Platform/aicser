'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { UpgradePrompt } from '@/components/layout/UpgradePrompt';
import { Database } from 'lucide-react';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { isEnterpriseEdition } from '@/utils/appPaths';

function LakehouseCEFallback() {
  const t = useTranslations('warehouse');
  return (
    <DashboardPageShell className="lakehouse-page">
      <DashboardPageHeader icon={<Database aria-hidden />} title={t('title')} />
      <UpgradePrompt icon={<Database aria-hidden />} title={t('ce_title')} description={t('ce_desc')} cta={t('ce_cta')} />
    </DashboardPageShell>
  );
}

/** Storage, compute and cost are admin settings now; old /lakehouse links land there.
 * The Gold tables tab moved with it; people browse lake tables in the Catalog. */
function LakehouseRedirect() {
  const router = useRouter();
  const searchParams = useSearchParams();
  useEffect(() => {
    const tab = searchParams?.get('tab');
    const section = tab && tab !== 'overview' ? `&section=${encodeURIComponent(tab)}` : '';
    router.replace(`/settings?tab=lakehouse${section}`);
  }, [router, searchParams]);
  return null;
}

export default function LakehouseRoute() {
  return isEnterpriseEdition() ? (
    <Suspense fallback={null}>
      <LakehouseRedirect />
    </Suspense>
  ) : (
    <LakehouseCEFallback />
  );
}
