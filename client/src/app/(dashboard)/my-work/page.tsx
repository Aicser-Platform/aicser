'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const MyWorkPage = dynamic(() => import('@/ee-lazy/MyWorkPage').then((m) => ({ default: m.MyWorkPage })), { ssr: false, loading: PageLoading });

export default function MyWorkRoute() {
  return isEnterpriseEdition() ? <MyWorkPage /> : null;
}
