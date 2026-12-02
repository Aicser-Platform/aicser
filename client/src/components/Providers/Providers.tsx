'use client';

import { AntdRegistry } from '@ant-design/nextjs-registry';
import { ReactNode, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { ThemeProvider } from './ThemeProvider';
import { BrandThemeProvider } from '@/ee/components/Providers/BrandThemeProvider';
import { LocaleProvider } from './LocaleProvider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OrgFontsLoader } from '@/hooks/useOrgFonts';
import { AuthModal } from '@/components/auth/AuthModal';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useAuthStore } from '@/stores/useAuthStore';
import ClientDebugOverlay from '@/components/DevTools/ClientDebugOverlay';
import { Toaster } from '@/components/aicser-ui/sonner';
import { installGateToastFilter } from '@/lib/ui/gatePrompts';

// A gate's prompt (keep your work, plans) replaces the screen's own error toast about it (lib/ui/gatePrompts).
if (typeof window !== 'undefined') installGateToastFilter();
import { DialogHost } from '@/components/aicser-ui/confirm';

const FeaturebaseMessenger = dynamic(
  () => import('@/ee/components/FeaturebaseMessenger/FeaturebaseMessenger'),
  { ssr: false, loading: () => null }
);

// Exported (not just module-local) so resetWorkspaceScope.ts can clear it on
// logout -- see the comment there for why: query keys like organizations'
// (['organizations', 'list']) aren't scoped by user identity, so without an
// explicit clear, a second account logging in on the same tab would see the
// *previous* account's cached organizations/projects/etc. until the
// 5-minute staleTime happened to lapse, at which point Header.tsx's "pick a
// valid org" reconciliation effect would run against that stale list and
// silently re-select an org the new user has no access to.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 1,
    },
  },
});

function AuthInitializer() {
  useEffect(() => {
    return useAuthStore.getState().init();
  }, []);
  return null;
}

function ChunkLoadRecovery() {
  useEffect(() => {
    const reloadKey = 'aicser-chunk-reload';
    const shouldReload = (message: string) =>
      message.includes('ChunkLoadError') ||
      message.includes('Loading chunk') ||
      (message.includes('SyntaxError') && message.includes('_next/static'));

    const reloadOnce = () => {
      if (sessionStorage.getItem(reloadKey)) {
        return;
      }
      sessionStorage.setItem(reloadKey, '1');
      window.location.reload();
    };

    const onError = (event: ErrorEvent) => {
      const message = event.message || '';
      if (shouldReload(message)) {
        reloadOnce();
      }
    };

    const onRejection = (event: PromiseRejectionEvent) => {
      const message = String(event.reason?.message ?? event.reason ?? '');
      if (shouldReload(message)) {
        reloadOnce();
      }
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <AntdRegistry>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <BrandThemeProvider>
            {/* Outside LocaleProvider: it waits for auth and renders nothing until its messages load. */}
            <AuthInitializer />
            <LocaleProvider>
              <OrgFontsLoader />
              <ChunkLoadRecovery />
              {children}
              <FeaturebaseMessenger />
              <ClientDebugOverlay />
              {/* One place every "Are you sure?" dialog opens (confirm() and dialog.confirm()). */}
              <DialogHost />
              {/* Sign in / sign up over any page: public pages and trial workspaces open it (openAuthModal). */}
              <AuthModal />
              {process.env.NODE_ENV === 'development' && (
                <ReactQueryDevtools initialIsOpen={false} />
              )}
            </LocaleProvider>
            {/* One toast area for every page (signed in or not): app toasts and the notify() messages. */}
            <div className="aicser-ui">
              <Toaster />
            </div>
          </BrandThemeProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </AntdRegistry>
  );
}
