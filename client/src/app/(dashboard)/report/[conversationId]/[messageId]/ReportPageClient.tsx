'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';

const PageFallback = PageLoading;

const EEReportPage = dynamic(
  () => import('@/ee-lazy/ReportPage').then((m) => ({ default: m.ReportPage })),
  { ssr: false, loading: PageFallback },
);

export default function ReportPageClient() {
  return <EEReportPage />;
}
