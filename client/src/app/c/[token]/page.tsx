'use client';

import dynamic from 'next/dynamic';
import '@/app/globals.css';
import { isEnterpriseEdition } from '@/utils/appPaths';

const PublicCustomerPage = dynamic(() => import('@/ee-lazy/PublicCustomerPage').then((m) => ({ default: m.PublicCustomerPage })), {
  ssr: false,
  // A plain placeholder while the page loads (no app chrome on a public page).
  loading: () => <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', color: '#8a8f98' }}>…</div>,
});

/** A customer's own page, from the link a business emailed them (Aicser Apps). */
export default function CustomerRoute() {
  if (!isEnterpriseEdition()) return null;
  return <PublicCustomerPage />;
}
