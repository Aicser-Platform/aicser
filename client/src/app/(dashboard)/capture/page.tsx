'use client';

import { Suspense } from 'react';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { CapturePage } from '@/components/drive/CapturePage';

export default function CaptureRoute() {
  return (
    <Suspense fallback={<PageLoading />}>
      <CapturePage />
    </Suspense>
  );
}
