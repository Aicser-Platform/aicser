'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';

const RecordingPage = dynamic(() => import('@/components/recordings/RecordingPage').then((m) => m.RecordingPage), { ssr: false, loading: () => <PageLoading /> });

export default function Page() {
  const id = useParams<{ id: string }>()?.id;
  return id ? <RecordingPage id={id} /> : null;
}
