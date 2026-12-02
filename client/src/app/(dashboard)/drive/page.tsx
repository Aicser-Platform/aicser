'use client';

import { Suspense } from 'react';
import { DrivePage } from '@/components/drive/DrivePage';

export default function DriveRoute() {
  return (
    <Suspense fallback={null}>
      <DrivePage />
    </Suspense>
  );
}
