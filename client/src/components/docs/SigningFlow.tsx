'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import type { MarkKind } from '@/lib/docs/seals';
import { sendSigning, type SigningRequest } from '@/lib/docs/signing';

const MARKS: MarkKind[] = ['sign', 'stamp', 'thumb'];

function blankParty() {
  return { name: '', email: '', mark: 'sign' as MarkKind };
}

export function SendDialog({
  open,
  fileId,
  onOpenChange,
  onSent,
}: Readonly<{
  open: boolean;
  fileId: string;
  onOpenChange: (open: boolean) => void;
  onSent: (request: SigningRequest) => void;
}>) {
  const t = useTranslations('docs_sign');
  const [parties, setParties] = useState([blankParty()]);
  const [order, setOrder] = useState<'sequential' | 'parallel'>('sequential');
  const [readNotice, setReadNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const markLabel = (mark: MarkKind) => t(mark === 'sign' ? 'signature' : mark === 'stamp' ? 'stamp' : 'thumb');

  const send = async () => {
    const named = parties
      .map((party) => ({ name: party.name.trim(), email: party.email.trim(), mark: party.mark }))
      .filter((party) => party.name || party.email);
    if (named.length === 0) {
      setError(t('need_party'));
      return;
    }
    if (!readNotice) {
      setError(t('need_notice'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      onSent(await sendSigning(fileId, named, order, t('disclosure')));
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('apply_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('send_title')}</DialogTitle>
          <DialogDescription>{t('send_intro')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {parties.map((party, index) => (
            <div key={index} className="flex flex-wrap gap-2">
              <Input
                value={party.name}
                placeholder={t('party_name')}
                aria-label={t('party_name')}
                onChange={(e) => setParties((rows) => rows.map((row, i) => (i === index ? { ...row, name: e.target.value } : row)))}
              />
              <Input
                value={party.email}
                placeholder={t('party_email')}
                aria-label={t('party_email')}
                onChange={(e) => setParties((rows) => rows.map((row, i) => (i === index ? { ...row, email: e.target.value } : row)))}
              />
              <select
                className="h-9 rounded-md border bg-background px-2 text-sm"
                aria-label={t('signature')}
                value={party.mark}
                onChange={(e) => setParties((rows) => rows.map((row, i) => (i === index ? { ...row, mark: e.target.value as MarkKind } : row)))}
              >
                {MARKS.map((mark) => (
                  <option key={mark} value={mark}>{markLabel(mark)}</option>
                ))}
              </select>
              {parties.length > 1 ? (
                <Button type="button" variant="ghost" onClick={() => setParties((rows) => rows.filter((_, i) => i !== index))}>
                  {t('remove')}
                </Button>
              ) : null}
            </div>
          ))}
          {parties.length < 12 ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setParties((rows) => [...rows, blankParty()])}>
              {t('add_party')}
            </Button>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant={order === 'sequential' ? 'default' : 'outline'} onClick={() => setOrder('sequential')}>
            {t('order_sequential')}
          </Button>
          <Button type="button" size="sm" variant={order === 'parallel' ? 'default' : 'outline'} onClick={() => setOrder('parallel')}>
            {t('order_parallel')}
          </Button>
        </div>
        <div className="max-h-36 overflow-auto rounded-md border bg-muted/40 p-3 text-xs leading-5">{t('disclosure')}</div>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={readNotice} onCheckedChange={(value) => setReadNotice(value === true)} className="mt-0.5" />
          <span>{t('read_notice')}</span>
        </label>
        <p className="text-xs text-muted-foreground">{t('limit')}</p>
        {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
        <DialogFooter>
          <Button type="button" disabled={busy} onClick={() => void send()}>{t('send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SigningStrip({
  request,
  frozen,
  canRevise,
  onAct,
  onDecline,
  onRevise,
}: Readonly<{
  request: SigningRequest;
  frozen: boolean;
  canRevise: boolean;
  onAct: () => void;
  onDecline: (reason: string) => void;
  onRevise: () => void;
}>) {
  const t = useTranslations('docs_sign');
  const [reason, setReason] = useState('');
  const [declining, setDeclining] = useState(false);
  const statusLabel = (party: SigningRequest['parties'][number]) => {
    if (party.status === 'signed') return t('signed_status');
    if (party.status === 'declined') return t('declined_status');
    if (party.status === 'current') return party.is_you ? t('your_turn') : t('signing_now');
    return t('waiting');
  };
  const headline = !request.matches_current
    ? t('changed')
    : request.status === 'completed' ? t('completed')
      : request.status === 'declined' ? t('declined_request')
        : request.status === 'superseded' ? t('superseded')
          : t('sent_status');
  return (
    <section className="border-b bg-background px-4 py-3 text-sm" aria-label={t('parties')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <strong>{headline}</strong>
        <span className="text-muted-foreground">{t('check', { code: request.hash_short })}</span>
        {request.you?.can_act ? (
          <Button type="button" size="sm" className="ml-auto" onClick={onAct}>{t('apply_yours')}</Button>
        ) : null}
        {request.you?.can_act ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setDeclining((v) => !v)}>{t('decline')}</Button>
        ) : null}
        {frozen && canRevise ? (
          <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={onRevise} title={t('new_version_hint')}>
            {t('new_version')}
          </Button>
        ) : null}
      </div>
      {declining ? (
        <form
          className="mb-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) onDecline(reason.trim());
          }}
        >
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('decline_reason')} aria-label={t('decline_reason')} />
          <Button type="submit" size="sm" variant="outline" disabled={!reason.trim()}>{t('decline')}</Button>
        </form>
      ) : null}
      <ul className="flex flex-wrap gap-2">
        {request.parties.map((party) => (
          <li key={party.id} className="rounded-md border px-2 py-1 text-xs leading-5">
            <div className="font-medium">{party.name}{party.is_you ? ` · ${t('you')}` : ''}</div>
            <div className="text-muted-foreground">
              {t(party.mark === 'sign' ? 'signature' : party.mark === 'stamp' ? 'stamp' : 'thumb')}
              {' · '}
              {statusLabel(party)}
            </div>
            {party.declined_reason ? <div className="text-muted-foreground">{party.declined_reason}</div> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
