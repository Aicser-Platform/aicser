'use client';

import { use } from 'react';
import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const WorkflowEditor = dynamic(() => import('@/ee-lazy/WorkflowEditor').then((m) => ({ default: m.WorkflowEditor })), { ssr: false, loading: PageLoading });

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  if (!isEnterpriseEdition()) return null;
  return <WorkflowEditor id={id} />;
}
