'use client';

import { Building2 } from 'lucide-react';
import { EnterpriseOnlyPage } from '@/components/layout/UpgradePrompt';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const CompanyPage = dynamic(() => import('@/ee-lazy/CompanyPage').then((m) => ({ default: m.CompanyPage })), { ssr: false, loading: PageLoading });

export default function CompanyRoute() {
  return isEnterpriseEdition() ? <CompanyPage /> : <EnterpriseOnlyPage icon={<Building2 aria-hidden />} />;
}
