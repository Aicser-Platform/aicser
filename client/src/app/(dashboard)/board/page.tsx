'use client';

import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { PageTitle } from '@/components/aicser-ui/page';
import { DashboardPageLoading } from '@/components/layout/DashboardPageShell';

// React Flow only on this page, and only in the browser (the board lives in localStorage).
const WhiteboardCanvas = dynamic(() => import('@/components/board/WhiteboardCanvas'), {
  ssr: false,
  loading: () => <DashboardPageLoading />,
});

export default function BoardPage() {
  const t = useTranslations('board');
  return (
    <AicserUi>
      <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
        <div className="px-4 pt-4 sm:px-6">
          <PageTitle title={t('title')} description={t('subtitle')} />
        </div>
        <div className="mt-3 min-h-0 flex-1 border-t">
          <Suspense fallback={null}>
            <WhiteboardCanvas />
          </Suspense>
        </div>
      </div>
    </AicserUi>
  );
}
