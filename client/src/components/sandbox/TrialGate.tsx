'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useSandboxStatus, type SandboxStatus } from '@/hooks/useSandboxStatus';
import { forgetTrial, hadTrial, isTrialEnded, markTrialEnded, onTrialEnded, rememberTrial, trialMayHaveEnded } from '@/lib/trialEnded';
import { asDynamicModule } from '@/utils/asDynamicModule';
import { ApiError, fetchApi } from '@/utils/api';

const TrialEnded = dynamic<{ picture?: HTMLElement | null }>(
  () => import('@/ee-lazy/TrialEnded').then((m) => asDynamicModule(m.TrialEnded, () => null)),
  { ssr: false, loading: () => null },
);

const isEnterprise = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());
const never = () => false;

/** A picture of the page as it was, to show blurred: no live components, so nothing in it can ask for anything. */
function pictureOf(node: HTMLElement | null): HTMLElement | null {
  if (!node?.firstElementChild) return null;
  const copy = node.cloneNode(true) as HTMLElement;
  const from = node.querySelectorAll('canvas');
  copy.querySelectorAll('canvas').forEach((canvas, i) => {
    try {
      canvas.getContext('2d')?.drawImage(from[i], 0, 0);
    } catch {
      // a chart that can't be copied stays blank behind the blur
    }
  });
  copy.querySelectorAll('iframe, video, audio, script, style, input[type="password"]').forEach((e) => e.remove());
  return copy;
}

/** Watches the trial while the app is open: its time, and the moment it runs out. */
function TrialWatch() {
  const status = useSandboxStatus();
  const until = status?.expires_at;
  const active = status?.active;
  useEffect(() => {
    if (!until) return;
    rememberTrial(until);
    if (!active) return markTrialEnded();
    const left = Date.parse(until) - Date.now();
    const timer = window.setTimeout(markTrialEnded, Math.min(Math.max(left, 0), 2_000_000_000));
    return () => window.clearTimeout(timer);
  }, [until, active]);
  return null;
}

/**
 * Around the whole app. While a sandbox trial runs this only watches the clock; once it is over the app is
 * taken down and one page takes its place: what they made, until when it is kept, and keeping it.
 */
export function TrialGate({ children }: { children: ReactNode }) {
  const ended = useSyncExternalStore(onTrialEnded, isTrialEnded, never);
  const [checking, setChecking] = useState(() => isEnterprise && typeof window !== 'undefined' && trialMayHaveEnded());
  const app = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!checking) return;
    let on = true;
    fetchApi<SandboxStatus>('/api/sandbox/status')
      .then((s) => (s.sandbox === false ? forgetTrial() : s.active ? rememberTrial(s.expires_at) : markTrialEnded()))
      .catch((error) => {
        if (error instanceof ApiError && error.status === 404) forgetTrial(); // kept, or another account now
      })
      .finally(() => on && setChecking(false));
    return () => {
      on = false;
    };
  }, [checking]);

  useEffect(() => onTrialEnded(() => {
    if (isTrialEnded()) setPicture(pictureOf(app.current));
  }), []);

  if (!isEnterprise) return <>{children}</>;
  if (ended) return <TrialEnded picture={picture} />;
  if (checking) return <PageLoading />;
  return (
    <div ref={app} style={{ display: 'contents' }}>
      {children}
      <TrialWatch />
    </div>
  );
}

/** Where someone signed out goes: after a trial that was erased, the sign-in page says so once. */
export function signedOutReason(): string {
  if (!isEnterprise || !hadTrial()) return '';
  const over = trialMayHaveEnded();
  forgetTrial();
  return over ? 'trial_over' : '';
}
