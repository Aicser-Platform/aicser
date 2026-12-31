'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import type { MarkKind } from '@/lib/docs/seals';
import { sendSigning, type SigningRequest } from '@/lib/docs/signing';
import { plainError } from '@/lib/ui/plainError';

const MARKS: MarkKind[] = ['sign', 'stamp', 'thumb'];

export interface PlannedParty {
  name: string;
  email: string;
  mark: MarkKind;
  /** The place in the document they sign. */
  field_id: string | null;
}

const blankParty = (): PlannedParty => ({ name: '', email: '', mark: 'sign', field_id: null });

export function SendDialog({
  open,
  fileId,
  places,
  onOpenChange,
  onSent,
}: Readonly<{
  /** The places to sign in the document: one party each, to begin with. */
  places: PlannedParty[];
  open: boolean;
  fileId: string;
  onOpenChange: (open: boolean) => void;
  onSent: (request: SigningRequest) => void;
}>) {
  const t = useTranslations('docs_sign');
  const [parties, setParties] = useState<PlannedParty[]>([blankParty()]);
  useEffect(() => {
    if (open) {
      setParties(places.length ? places : [blankParty()]);
      setReadNotice(false);
      setError('');
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const [order, setOrder] = useState<'sequential' | 'parallel'>('sequential');
  const [readNotice, setReadNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const markLabel = (mark: MarkKind) => t(mark === 'sign' ? 'signature' : mark === 'stamp' ? 'stamp' : 'thumb');

  const send = async () => {
    const named = parties
      .map((party) => ({ name: party.name.trim(), email: party.email.trim(), mark: party.mark, field_id: party.field_id }))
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
      setError(plainError(err, t('apply_failed')));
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
            <div key={index} className="flex gap-2">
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
              <NativeSelect size="sm" aria-label={t('kind')} disabled={party.field_id !== null} value={party.mark} onChange={(e) => setParties((rows) => rows.map((row, i) => (i === index ? { ...row, mark: e.target.value as MarkKind } : row)))}>
                {MARKS.map((mark) => <NativeSelectOption key={mark} value={mark}>{markLabel(mark)}</NativeSelectOption>)}
              </NativeSelect>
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
        {parties.length > 1 ? (
          <Segmented<'sequential' | 'parallel'> label={t('order')} size="sm" value={order} onChange={setOrder} options={[{ value: 'sequential', label: t('order_sequential') }, { value: 'parallel', label: t('order_parallel') }]} />
        ) : null}
        <div className="flex flex-col gap-1">
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={readNotice} onCheckedChange={(value) => setReadNotice(value === true)} className="mt-0.5" />
            <span>{t('agree_send')}</span>
          </label>
          <details className="pl-6 text-sm">
            <summary className="cursor-pointer text-primary">{t('terms')}</summary>
            <p className="m-0 mt-1 max-h-40 overflow-auto text-xs leading-5 text-muted-foreground">{t('disclosure')}</p>
          </details>
        </div>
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
