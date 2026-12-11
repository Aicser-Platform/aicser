'use client';

/**
 * An app opened as its own mini app (/m/{appId}): full screen, without Aicser's sidebar and header — the mini app has
 * its own menu and a way back. Signed-in people only, as in the dashboard.
 */

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/useAuthStore';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { signedOutReason } from '@/components/sandbox/TrialGate';
import '@/app/globals.css';
// The mini app is built from the Aicser UI kit only: its classes and tokens (outside the dashboard, nothing loads them).
import '@/styles/aicser-ui.css';

export default function MiniAppLayout({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, authLoading } = useAuthStore();
  const router = useRouter();
  useEffect(() => {
    if (authLoading || isAuthenticated) return;
    const over = signedOutReason();
    router.replace(`/login${over ? `?reason=${over}` : window.location.search}`);
  }, [authLoading, isAuthenticated, router]);
  if (authLoading) return <PageLoading />;
  if (!isAuthenticated) return null;
  return <>{children}</>;
}
