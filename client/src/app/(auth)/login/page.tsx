'use client';

import { useEffect } from 'react';
import { AuthPanel } from '@/components/auth/AuthPanel';
import { captureReferralFromSearch } from '@/services/referrals';

export const dynamic = 'force-dynamic';

/** Sign in or sign up. The same panel opens as a modal from public pages and trial workspaces. */
export default function LoginPage() {
  useEffect(() => {
    if (typeof window !== 'undefined') captureReferralFromSearch(window.location.search);
  }, []);
  return <AuthPanel variant="page" />;
}
