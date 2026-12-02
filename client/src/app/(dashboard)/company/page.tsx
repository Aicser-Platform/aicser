'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const CompanyPage = dynamic(() => import('@/ee-lazy/CompanyPage').then((m) => ({ default: m.CompanyPage })), { ssr: false, loading: PageLoading });

export default function CompanyRoute() {
  return isEnterpriseEdition() ? <CompanyPage /> : null;
}
