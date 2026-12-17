'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Route as RouteIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { PageBody } from '@/components/aicser-ui/page';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();


/** Community edition: pipelines are part of the Enterprise data platform. */
function PipelinesCEFallback() {
  const t = useTranslations('data_platform');
  return (
    <PageBody>
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card p-10 text-center">
        <RouteIcon className="size-8 text-primary-hover dark:text-primary" aria-hidden />
        <h1 className="m-0 text-base font-semibold">{t('upgrade_title')}</h1>
        <p className="m-0 max-w-md text-sm text-muted-foreground">{t('pipeline_upgrade_desc')}</p>
        <Button onClick={() => window.dispatchEvent(new CustomEvent('open-pricing-modal'))}>{t('view_plans')}</Button>
      </div>
    </PageBody>
  );
}

/** Pipelines are Prepare's second tab: getting data ready is one page (clean once, or copy on a schedule). */
export default function PipelinesPage() {
  const router = useRouter();
  useEffect(() => {
    if (isEE) router.replace('/prepare?tab=pipelines');
  }, [router]);
  if (!isEE) return <PipelinesCEFallback />;
  return <PageLoading />;
}
