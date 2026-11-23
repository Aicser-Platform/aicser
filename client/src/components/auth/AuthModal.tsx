'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogTitle } from '@/components/aicser-ui/dialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';

// Loaded when first opened: most visitors never need it, and the panel brings the sign-in styles.
const AuthPanel = dynamic(() => import('./AuthPanel').then((m) => m.AuthPanel), {
  ssr: false,
  loading: () => (
    <div className="flex justify-center py-12">
      <Spinner className="size-6" />
    </div>
  ),
});

export const AUTH_MODAL_EVENT = 'aicser:auth';

export interface AuthModalRequest {
  mode?: 'signin' | 'signup';
  /** Where to go once signed in; a same-site path. */
  next?: string;
}

/** Open sign-in / sign-up over the current page (public pages, trial workspaces). */
export function openAuthModal(request: AuthModalRequest = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(AUTH_MODAL_EVENT, { detail: request }));
}

/** Mounted once for the whole app; anything can open it with openAuthModal. */
export function AuthModal() {
  const t = useTranslations('auth');
  const [request, setRequest] = useState<AuthModalRequest | null>(null);

  useEffect(() => {
    const onOpen = (event: Event) => setRequest(((event as CustomEvent).detail as AuthModalRequest) || {});
    window.addEventListener(AUTH_MODAL_EVENT, onOpen);
    return () => window.removeEventListener(AUTH_MODAL_EVENT, onOpen);
  }, []);

  return (
    <Dialog open={request !== null} onOpenChange={(open) => { if (!open) setRequest(null); }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <DialogTitle className="sr-only">{t('sign_in')}</DialogTitle>
        <AicserUi>
          {request ? (
            <AuthPanel
              key={`${request.mode ?? 'signin'}:${request.next ?? ''}`}
              variant="modal"
              next={request.next}
              initialMode={request.mode}
            />
          ) : null}
        </AicserUi>
      </DialogContent>
    </Dialog>
  );
}

export default AuthModal;
