'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';

/** Assistants are the first tab of AI team (/agent); a single assistant still opens at /agents/[id]. */
function ToAiTeam() {
  const router = useRouter();
  const params = useSearchParams();
  useEffect(() => {
    const view = params?.get('view');
    router.replace(view ? `/agent?view=${encodeURIComponent(view)}` : '/agent');
  }, [params, router]);
  return <PageLoading />;
}

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ToAiTeam />
    </Suspense>
  );
}
