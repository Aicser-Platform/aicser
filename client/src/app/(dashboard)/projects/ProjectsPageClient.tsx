'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';

const PageFallback = PageLoading;

const EEProjectsPage = dynamic(
  () => import('@/ee-lazy/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
  { ssr: false, loading: PageFallback },
);

export default function ProjectsPageClient() {
  return <EEProjectsPage />;
}
