'use client';

/** The page behind an approval request in My work: what is asked, how much, by which task, and Approve / Decline for
 * the person it waits for. The person who asked sees where it stands. What happens next belongs to whatever asked
 * (an assistant's task resumes, an app step moves on). */
import { type ReactNode, useEffect, useState } from 'react';
import { CircleCheck, CircleX, ShieldCheck } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { fetchApi } from '@/utils/api';
import { plainError } from '@/lib/ui/plainError';

export type ApprovalRequest = {
  id: string; kind: string; title: string; summary: string | null; requested_by: string | null;
  status: 'pending' | 'approved' | 'declined' | 'withdrawn' | 'expired';
  payload: { area?: string; amount?: number | null; task?: string; arguments?: Record<string, unknown> } & Record<string, unknown>;
  can_decide?: boolean;
};

const ROOT = 'api/notifications/approval-requests';
export const getApprovalRequest = (id: string) => fetchApi<ApprovalRequest>(`${ROOT}/${encodeURIComponent(id)}`);
export const decideApprovalRequest = (id: string, approve: boolean) =>
  fetchApi<ApprovalRequest>(`${ROOT}/${encodeURIComponent(id)}/decide`, { method: 'POST', body: JSON.stringify({ approve }) });

function show(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function ApprovalRequestPage({ request: initial }: { request: ApprovalRequest }) {
  const t = useTranslations('approval_request');
  const format = useFormatter();
  const [request, setRequest] = useState(initial);
  const [busy, setBusy] = useState<'approve' | 'decline' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (approve: boolean) => {
    setBusy(approve ? 'approve' : 'decline');
    setError(null);
    try {
      setRequest({ ...(await decideApprovalRequest(request.id, approve)), can_decide: false });
    } catch (e) {
      setError(plainError(e, t('error')));
    } finally {
      setBusy(null);
    }
  };

  const p = request.payload || {};
  const args = Object.entries(p.arguments || {}).filter(([, v]) => show(v) !== '');
  return (
    <DashboardPageShell>
      <DashboardPageHeader icon={<ShieldCheck />} title={request.title} description={request.summary ?? undefined} />
      <AicserUi>
        <div className="page-body max-w-[720px]">
          <div className="flex w-full flex-col gap-4">
            <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
              {typeof p.amount === 'number' ? (
                <><dt className="text-muted-foreground">{t('amount')}</dt><dd className="m-0">{format.number(p.amount)}</dd></>
              ) : null}
              {p.task ? <><dt className="text-muted-foreground">{t('task')}</dt><dd className="m-0">{p.task}</dd></> : null}
              {args.map(([k, v]) => (
                <span key={k} className="contents">
                  <dt className="text-muted-foreground">{k.replace(/_/g, ' ')}</dt>
                  <dd className="m-0 break-words">{show(v).slice(0, 400)}</dd>
                </span>
              ))}
            </dl>
            {request.status !== 'pending' ? (
              <Empty icon={request.status === 'approved' ? <CircleCheck /> : <CircleX />}
                title={t(`${request.status}_title`)} description={t(`${request.status}_desc`)} />
            ) : request.can_decide ? (
              <div className="flex flex-wrap gap-2">
                <Button disabled={!!busy} onClick={() => void decide(true)}>{busy === 'approve' ? <Spinner /> : null}{t('approve')}</Button>
                <Button variant="outline" disabled={!!busy} onClick={() => void decide(false)}>{busy === 'decline' ? <Spinner /> : null}{t('decline')}</Button>
              </div>
            ) : <span className="text-sm text-muted-foreground">{t('waiting')}</span>}
            {error ? <span className="text-destructive">{error}</span> : null}
          </div>
        </div>
      </AicserUi>
    </DashboardPageShell>
  );
}

/** Loads the request; ``fallback`` renders kinds with their own page (an outside AI client's change). */
export function ApprovalRequestLoader({ id, fallback }: { id: string; fallback?: (kind: string) => ReactNode | null }) {
  const t = useTranslations('approval_request');
  const [request, setRequest] = useState<ApprovalRequest | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let live = true;
    getApprovalRequest(id).then((r) => live && setRequest(r)).catch(() => live && setMissing(true));
    return () => { live = false; };
  }, [id]);
  if (missing) {
    return (
      <DashboardPageShell>
        <AicserUi><Empty title={t('missing_title')} description={t('missing_desc')} /></AicserUi>
      </DashboardPageShell>
    );
  }
  if (!request) return <PageLoading />;
  const own = fallback?.(request.kind);
  return own ?? <ApprovalRequestPage request={request} />;
}
