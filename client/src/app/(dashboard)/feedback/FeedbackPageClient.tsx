'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';

const PageFallback = PageLoading;

const EEFeedbackPage = dynamic(
  () => import('@/ee-lazy/FeedbackPage').then((m) => ({ default: m.FeedbackPage })),
  { ssr: false, loading: PageFallback },
);

export default function FeedbackPageClient() {
  return <EEFeedbackPage />;
}
