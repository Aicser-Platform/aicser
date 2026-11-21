'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';

const PageFallback = PageLoading;

const EESupportPage = dynamic(
  () => import('@/ee-lazy/SupportPage').then((m) => ({ default: m.SupportPage })),
  { ssr: false, loading: PageFallback },
);

export default function SupportPageClient() {
  return <EESupportPage />;
}
