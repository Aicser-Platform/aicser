'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';

// The spreadsheet engine is WebAssembly and draws on a canvas: browser only.
const WorkbookEditor = dynamic(() => import('../components/WorkbookEditor').then((m) => m.WorkbookEditor), {
  ssr: false,
  loading: () => (
    <AicserUi>
      <div className="wb-loading"><Spinner className="size-5" /></div>
    </AicserUi>
  ),
});

export default function WorkbookPage() {
  const params = useParams();
  const id = typeof params?.id === 'string' ? params.id : '';
  return (
    <DashboardPageShell fillHeight fullBleed>
      <WorkbookEditor key={id} workbookId={id} />
    </DashboardPageShell>
  );
}
