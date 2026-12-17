'use client';

import dynamic from 'next/dynamic';
import '@/app/globals.css';
import { isEnterpriseEdition } from '@/utils/appPaths';

const PublicPaymentPage = dynamic(() => import('@/ee-lazy/PublicPaymentPage').then((m) => ({ default: m.PublicPaymentPage })), {
  ssr: false,
  // A plain placeholder while the page loads (no app chrome on a public page).
  loading: () => <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', color: '#8a8f98' }}>…</div>,
});

/** A payment link a business sent (Aicser Apps). */
export default function PayRoute() {
  if (!isEnterpriseEdition()) return null;
  return <PublicPaymentPage />;
}
