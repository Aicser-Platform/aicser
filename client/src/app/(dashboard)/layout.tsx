'use client';

import CustomLayout from '@/layouts/DashboardLayout/DashboardLayout';
import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/useAuthStore';
import dynamic from 'next/dynamic';
import { asDynamicModule } from '@/utils/asDynamicModule';
import { BootSkeleton } from '@/components/ui/BootSkeleton';
import { SkipToContentLink } from '@/components/layout/SkipToContentLink';
import { CommandPalette } from '@/components/search/CommandPalette';
import { TrialGate, signedOutReason } from '@/components/sandbox/TrialGate';
import GlobalPricingModal from '@/components/GlobalPricingModal';
import { GuideHost } from '@/components/guide/GuideHost';
import { UploadReadinessWatcher } from '@/components/prep/UploadReadinessWatcher';
import { claimPendingReferralIfAuthenticated } from '@/services/referrals';
import '@/app/globals.css';

/** The screen recorder: above every page, so a recording goes on while moving around. */
const RecorderHost = dynamic(() => import('@/recorder/RecorderHost').then((m) => m.RecorderHost), { ssr: false, loading: () => null });

const isEE = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());

const BillingSuccessHandler = dynamic(
  () => import('@/ee-lazy/BillingSuccessHandler').then((m) => asDynamicModule(m.BillingSuccessHandler, () => null)),
  { ssr: false, loading: () => null },
);
const LicenseNotice = dynamic(
  () => import('@/ee-lazy/LicenseNotice').then((m) => asDynamicModule(m.LicenseNotice, () => null)),
  { ssr: false, loading: () => null },
);
const TrialExpiryBanner = dynamic(
  () => import('@/ee-lazy/TrialExpiryBanner').then((m) => asDynamicModule(m.TrialExpiryBanner, () => null)),
  { ssr: false, loading: () => null },
);

/**
 * Initialises the EE subscription store on every dashboard mount.
 * The CE stub's init() is a noop, so this is safe in both editions.
 * Without this call the store stays at planType='free' (default) forever.
 */
function SubscriptionInitializer() {
  const { isAuthenticated } = useAuthStore();

  useEffect(() => {
    if (!isAuthenticated) return;
    void claimPendingReferralIfAuthenticated();
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !isEE) return;
    // Trigger EE subscription store init whenever the user becomes authenticated.
    // Always init — don't skip on planType='team' since it may be stale from a
    // previous session or a DB update that hasn't propagated to the store yet.
    import('@/stores/useSubscriptionStore')
      .then(({ useSubscriptionStore }) => {
        const store = (useSubscriptionStore as unknown as {
          getState?: () => { init: () => Promise<void>; planType: string };
        }).getState?.();
        if (store) void store.init();
      })
      .catch(() => {});
  }, [isAuthenticated]);

  // The store otherwise only fetches once per login — a plan change made
  // outside the in-app upgrade flow (trial provisioned via billing webhook,
  // admin action, etc.) during a long-running session never propagates until
  // something explicitly refetches. Bringing the tab back into focus is a
  // reasonable, low-noise moment to check — refreshIfStale no-ops if the last
  // fetch was under a minute ago, so this doesn't hammer the API.
  useEffect(() => {
    if (!isAuthenticated) return;
    void claimPendingReferralIfAuthenticated();
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !isEE) return;
    const onFocus = () => {
      import('@/stores/useSubscriptionStore')
        .then(({ useSubscriptionStore }) => {
          const store = (useSubscriptionStore as unknown as {
            getState?: () => { refreshIfStale: (maxAgeMs?: number) => Promise<void> };
          }).getState?.();
          if (store) void store.refreshIfStale();
        })
        .catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [isAuthenticated]);

  return null;
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, authLoading } = useAuthStore();
  const router = useRouter();

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      const over = signedOutReason();
      const search = over ? `?reason=${over}` : window.location.search;
      const hash = window.location.hash;
      router.replace(`/login${search}${hash}`);
    }
  }, [authLoading, isAuthenticated, router]);

  if (authLoading) {
    return <BootSkeleton />;
  }
  if (!isAuthenticated) return null;
  return <>{children}</>;
}

const DashboardLayout: React.FC<{ children: React.ReactNode }> = React.memo(({ children }) => {
  return (
    <ProtectedRoute>
      <TrialGate>
      <SkipToContentLink />
      <SubscriptionInitializer />
      <CustomLayout banner={<><LicenseNotice /><TrialExpiryBanner /></>}>
        <GuideHost />
        {children}
      </CustomLayout>
      <BillingSuccessHandler />
      {/* The one listener for upgrade CTAs and plan-limit errors (open-pricing-modal), on every page. */}
      <GlobalPricingModal />
      <CommandPalette />
      <UploadReadinessWatcher />
      <RecorderHost />
      </TrialGate>
    </ProtectedRoute>
  );
});

DashboardLayout.displayName = 'DashboardLayout';

export default DashboardLayout;
