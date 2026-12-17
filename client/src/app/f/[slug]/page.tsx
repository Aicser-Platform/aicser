'use client';

import dynamic from 'next/dynamic';
import '@/app/globals.css';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { UiText } from '@/lib/i18n/uiText';

const PublicFormPage = dynamic(() => import('@/ee-lazy/PublicFormPage').then((m) => ({ default: m.PublicFormPage })), {
  ssr: false,
  // A plain placeholder while the form loads (no app chrome on a public page).
  loading: () => <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', color: '#8a8f98' }}><UiText s="Loading form…" /></div>,
});

/** A form opened from its link (Aicser Apps). */
export default function FormRoute() {
  if (!isEnterpriseEdition()) return null;
  return <PublicFormPage />;
}
