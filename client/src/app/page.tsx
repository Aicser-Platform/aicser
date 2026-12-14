'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/useAuthStore';
import { getDefaultAppPath } from '@/utils/appPaths';
import { BootSkeleton } from '@/components/ui/BootSkeleton';

export const dynamic = 'force-dynamic';

/** "/": the proxy already sends people to the app or to sign-in; this only catches a client-side visit. */
export default function HomePage() {
  const router = useRouter();
  const { isAuthenticated, authLoading } = useAuthStore();

  useEffect(() => {
    if (authLoading) return;
    if (isAuthenticated) {
      router.replace(getDefaultAppPath());
    } else if (window.location.search || window.location.hash) {
      router.replace(`/login${window.location.search}${window.location.hash}`);
    } else {
      router.replace('/try?auto=1');
    }
  }, [authLoading, isAuthenticated, router]);

  return <BootSkeleton />;
}
