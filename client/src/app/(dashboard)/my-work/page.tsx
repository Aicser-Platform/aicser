'use client';

import { Inbox } from 'lucide-react';
import { EnterpriseOnlyPage } from '@/components/layout/UpgradePrompt';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const MyWorkPage = dynamic(() => import('@/ee-lazy/MyWorkPage').then((m) => ({ default: m.MyWorkPage })), { ssr: false, loading: PageLoading });

export default function MyWorkRoute() {
  return isEnterpriseEdition() ? <MyWorkPage /> : <EnterpriseOnlyPage icon={<Inbox aria-hidden />} />;
}
