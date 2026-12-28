'use client';

import dynamic from 'next/dynamic';
import { isEnterpriseEdition } from '@/utils/appPaths';

const PhoneScannerPage = dynamic(
  () => import('@/ee-lazy/PhoneScannerPage').then((m) => ({ default: m.PhoneScannerPage })),
  {
    ssr: false,
    loading: () => <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>…</div>,
  }
);

export function PhoneScanner() {
  return isEnterpriseEdition() ? <PhoneScannerPage /> : null;
}
