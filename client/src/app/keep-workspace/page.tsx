'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import '@/styles/aicser-ui.css';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { dropClaimTicket, heldClaimTicket, resumeTrialWorkspace } from '@/lib/sandboxClaim';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useProjectStore } from '@/stores/useProjectStore';
import type { Organization } from '@/types/organization.type';
import { ApiError, fetchApi } from '@/utils/api';

/**
 * Where sign-in lands someone keeping a trial workspace: the workspace, and everything they made in it,
 * becomes this account's, then the app opens on it.
 */
export default function KeepWorkspacePage() {
  const t = useTranslations('sandbox');
  const [problem, setProblem] = useState<string | null>(null);
  // This tab's ticket, or '' when the browser's cookie carries it (sign-up confirmed from an email, in another tab).
  const [ticket, setTicket] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const held = heldClaimTicket() ?? '';
    setTicket(held);
    void (async () => {
      try {
        const kept = await fetchApi<{ organization_id: string }>('/api/sandbox/claim', {
          method: 'POST',
          body: JSON.stringify(held ? { ticket: held } : {}),
        });
        dropClaimTicket();
        try {
          const data = await fetchApi<{ organizations?: Organization[] } | Organization[]>('/organizations');
          const list = Array.isArray(data) ? data : data?.organizations ?? [];
          const org = list.find((o) => String(o.id) === String(kept.organization_id));
          if (org) {
            useOrganizationStore.getState().setCurrentOrganization(org);
            useProjectStore.getState().clearProject();
          }
        } catch {
          // the workspace switcher picks an organization on its own
        }
        window.location.assign('/chat');
      } catch (error) {
        if (error instanceof ApiError && error.detail?.code === 'no_ticket') {
          window.location.replace('/chat'); // nothing waiting to be kept
          return;
        }
        setProblem((error instanceof Error && error.message) || t('failed'));
      }
    })();
  }, [t]);

  const backToTrial = async () => {
    if (ticket === null) return;
    setBusy(true);
    try {
      await resumeTrialWorkspace(ticket);
    } catch (error) {
      setBusy(false);
      setProblem((error instanceof Error && error.message) || t('failed'));
    }
  };

  return (
    <AicserUi>
      <main className="mx-auto w-full px-4" style={{ maxWidth: 440, margin: '18vh auto' }}>
        {problem ? (
          <div className="flex flex-col gap-4">
            <h1 className="m-0 text-xl font-semibold">{t('claim_failed_title')}</h1>
            <Alert variant="destructive" title={problem} />
            <div className="flex flex-wrap gap-2">
              {ticket !== null ? (
                <Button onClick={() => void backToTrial()} disabled={busy}>
                  {busy ? <Spinner /> : null}
                  {t('back_to_trial')}
                </Button>
              ) : null}
              <Button variant="outline" onClick={() => { dropClaimTicket(); window.location.assign('/chat'); }}>
                {t('continue_to_app')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 text-center">
            <Spinner className="size-7" />
            <p className="m-0 text-sm text-muted-foreground">{t('claiming')}</p>
          </div>
        )}
      </main>
    </AicserUi>
  );
}
