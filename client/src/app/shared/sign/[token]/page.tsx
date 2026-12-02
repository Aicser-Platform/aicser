'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import '@/styles/docs.css';
import { DocumentReader } from '@/components/docs/DocumentReader';
import { SignDialog } from '@/components/docs/SignDialog';
import { guestAct, guestCode, guestView, type GuestView } from '@/lib/docs/signing';

export default function GuestSignPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? '';
  const t = useTranslations('docs_sign');
  const [view, setView] = useState<GuestView | null>(null);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [codeNote, setCodeNote] = useState('');
  const [reason, setReason] = useState('');
  const [padOpen, setPadOpen] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => {
    if (!token) return;
    let live = true;
    guestView(token).then(
      (next) => { if (live) setView(next); },
      (err: unknown) => { if (live) setError(err instanceof Error ? err.message : t('apply_failed')); },
    );
    return () => { live = false; };
  }, [token, t]);

  if (error && !view) {
    return <main className="mx-auto max-w-2xl p-6 text-sm text-destructive">{error}</main>;
  }
  if (!view) {
    return <main className="mx-auto max-w-2xl p-6 text-sm text-muted-foreground">{t('sent_status')}</main>;
  }
  const status =
    done ||
    (view.status === 'superseded' ? t('superseded')
      : view.status === 'declined' && view.your_status !== 'declined' ? t('declined_request')
        : view.your_status === 'signed' ? t('guest_done')
          : view.your_status === 'declined' ? t('guest_declined')
            : view.can_act ? '' : t('guest_waiting'));

  return (
    <main className="mx-auto max-w-4xl space-y-4 p-6">
      <header>
        <p className="text-sm text-muted-foreground">{view.sender_name}</p>
        <h1 className="text-xl font-semibold">{view.title}</h1>
        <p className="text-xs text-muted-foreground">{t('check', { code: view.hash_short })}</p>
      </header>
      <div className="flex h-[60vh] overflow-hidden rounded-md border">
        <DocumentReader
          body={view.body}
          places={{ seals: view.seals, canSign: (id) => view.can_act && !done && code.trim().length >= 6 && id === view.field_id, onSign: () => setPadOpen(true) }}
        />
      </div>
      <ul className="flex flex-wrap gap-2 text-xs">
        {view.parties.map((party, index) => (
          <li key={`${party.name}-${index}`} className="rounded-md border px-2 py-1">
            {party.name}{party.is_you ? ` · ${t('you')}` : ''} · {
              party.status === 'signed' ? t('signed_status')
                : party.status === 'declined' ? t('declined_status')
                  : party.status === 'current' ? (party.is_you ? t('your_turn') : t('signing_now'))
                    : t('waiting')
            }
          </li>
        ))}
      </ul>
      {status ? <p className="text-sm">{status}</p> : null}
      {view.can_act && !done ? (
        <div className="space-y-2">
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void guestCode(token).then(
                  (sent) => setCodeNote(t('code_sent', { email: sent.email })),
                  (err: unknown) => setError(err instanceof Error ? err.message : t('apply_failed')),
                );
              }}
            >
              {t('send_code')}
            </Button>
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t('code_placeholder')} aria-label={t('code_placeholder')} />
          </div>
          {codeNote ? <p className="text-xs text-muted-foreground">{codeNote}</p> : null}
          <div className="flex gap-2">
            <Button type="button" disabled={code.trim().length < 6} onClick={() => setPadOpen(true)}>{t('apply_yours')}</Button>
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void guestAct(token, { code: code.trim(), decline: true, reason: reason.trim() }).then(
                () => setDone(t('guest_declined')),
                (err: unknown) => setError(err instanceof Error ? err.message : t('apply_failed')),
              );
            }}
          >
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('decline_reason')} aria-label={t('decline_reason')} />
            <Button type="submit" variant="outline" disabled={!reason.trim() || code.trim().length < 6}>{t('decline')}</Button>
          </form>
          {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
          <SignDialog
            open={padOpen}
            fileId={token}
            fixedMark={view.mark}
            disclosureText={view.disclosure}
            guest
            onOpenChange={setPadOpen}
            onSealed={() => undefined}
            onApply={async (image, statement, disclosure) => {
              await guestAct(token, { code: code.trim(), mark_image: image, statement, disclosure });
              setDone(t('guest_done'));
              guestView(token).then(setView, () => undefined);
            }}
          />
        </div>
      ) : null}
    </main>
  );
}
