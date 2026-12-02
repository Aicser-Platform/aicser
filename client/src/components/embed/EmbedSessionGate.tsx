'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import type { EmbedSessionState } from '@/hooks/useEmbedSession';

/**
 * Shows an embed page's content once its session is open (useEmbedSession): a spinner while
 * the link is exchanged, a plain explanation when it can't be (expired, already used, wrong
 * site), and a banner when the session ran out and the host page didn't renew it.
 */
export function EmbedSessionGate({
  session,
  children,
}: {
  session: EmbedSessionState;
  children: React.ReactNode;
}) {
  const t = useTranslations('embed_session');
  if (session.status === 'opening') {
    return (
      <AicserUi>
        <div className="flex min-h-[240px] items-center justify-center">
          <Spinner className="size-6" label={t('opening')} />
        </div>
      </AicserUi>
    );
  }
  if (session.status === 'error' && !session.token) {
    return (
      <AicserUi>
        <Empty title={t('error_title')} description={session.error || t('error_message')} />
      </AicserUi>
    );
  }
  return (
    <>
      {session.status === 'expired' ? (
        <AicserUi>
          <Alert variant="warning" title={t('expired')} className="sticky top-0 z-20" />
        </AicserUi>
      ) : null}
      {children}
    </>
  );
}
