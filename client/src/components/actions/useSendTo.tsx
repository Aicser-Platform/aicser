'use client';

import React, { useState } from 'react';
import { Mail, Send, Settings, Trash2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import {
  createDestination, deleteDestination, listDestinations, sendResult,
  type DestinationKind, type ResultPayload,
} from '@/api/actions';
import { notify as message } from '@/lib/ui/notify';
import { startWork } from '@/lib/ui/backgroundWork';
import { plainError } from '@/lib/ui/plainError';

const MAX_ROWS = 5000;

type SendMenuItem = {
  key: string;
  icon?: React.ReactNode;
  label?: React.ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  children?: SendMenuItem[];
  type?: 'divider';
};

/**
 * "Send to…" for any result: a submenu of the organization's destinations (email, webhook, Slack,
 * Teams) and a manager to set them up. Returns menu items to merge into an existing menu, and the
 * manager dialog to render once.
 */
export function useSendTo() {
  const t = useTranslations('actions');
  const qc = useQueryClient();
  const [managing, setManaging] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<DestinationKind>('email');
  const [recipients, setRecipients] = useState('');
  const [url, setUrl] = useState('');
  const [formError, setFormError] = useState('');
  const { data: destinations } = useQuery({
    queryKey: ['actions', 'destinations'],
    queryFn: listDestinations,
    enabled: isEnterpriseEdition,
    staleTime: 60_000,
  });

  const send = async (id: string, getResult: () => ResultPayload | null) => {
    const result = getResult();
    if (!result) return;
    if (result.rows.length > MAX_ROWS) {
      message.warning(t('too_many_rows', { max: MAX_ROWS.toLocaleString() }));
      return;
    }
    const work = startWork(t('sending'));
    try {
      const res = await sendResult(id, { ...result, link: result.link ?? window.location.href });
      work.done(t('sent', { destination: res.destination }));
    } catch {
      work.fail(t('send_failed'), () => void send(id, getResult));
    }
  };

  const items = (getResult: () => ResultPayload | null, disabled = false): SendMenuItem[] =>
    isEnterpriseEdition
      ? [
          {
            key: 'send-to',
            icon: <Send className="size-4" />,
            label: t('send_to'),
            disabled,
            children: [
              ...(destinations ?? []).map((d) => ({
                key: `send-${d.id}`,
                label: `${d.name} · ${t(`kind_${d.kind}`)}`,
                onClick: () => void send(d.id, getResult),
              })),
              ...((destinations ?? []).length ? [{ key: 'send-divider', type: 'divider' as const }] : []),
              { key: 'send-manage', icon: <Settings className="size-4" />, label: t('manage'), onClick: () => setManaging(true) },
            ],
          },
        ]
      : [];

  const reset = () => {
    setName('');
    setKind('email');
    setRecipients('');
    setUrl('');
    setFormError('');
  };

  const add = async () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 120) {
      setFormError(t('field_name'));
      return;
    }
    const addressList = recipients.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
    if (kind === 'email' && !addressList.length) {
      setFormError(t('field_recipients'));
      return;
    }
    if (kind !== 'email' && !/^https?:\/\/\S+$/i.test(url.trim())) {
      setFormError(t(`field_url_${kind}`));
      return;
    }
    setFormError('');
    try {
      await createDestination({
        name: trimmed,
        kind,
        recipients: kind === 'email' ? addressList : undefined,
        url: kind !== 'email' ? url.trim() : undefined,
      });
      reset();
      void qc.invalidateQueries({ queryKey: ['actions', 'destinations'] });
    } catch (err) {
      message.error(plainError(err));
    }
  };

  const manager = (
    <Dialog open={managing} onOpenChange={(next) => { if (!next) setManaging(false); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('manage_title')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {(destinations ?? []).length === 0 ? <Empty description={t('none')} /> : (destinations ?? []).map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-2 border-b py-2">
              <div className="flex min-w-0 flex-col">
                <span>{d.name}</span>
                <span className="text-xs text-muted-foreground">
                  {t(`kind_${d.kind}`)} · {d.kind === 'email' ? d.recipients.join(', ') : d.address}
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('remove')}
                onClick={async () => {
                  await deleteDestination(d.id);
                  void qc.invalidateQueries({ queryKey: ['actions', 'destinations'] });
                }}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-start gap-2">
            <Field className="w-56">
              <FieldLabel htmlFor="send-name">{t('field_name')}</FieldLabel>
              <Input id="send-name" value={name} placeholder={t('field_name_placeholder')} maxLength={120} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="send-kind">{t('field_kind')}</FieldLabel>
              <NativeSelect id="send-kind" className="w-36" value={kind} onChange={(e) => setKind(e.target.value as DestinationKind)}>
                {(['email', 'slack', 'teams', 'webhook'] as DestinationKind[]).map((k) => (
                  <NativeSelectOption key={k} value={k}>{t(`kind_${k}`)}</NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          {kind === 'email' ? (
            <Field>
              <FieldLabel htmlFor="send-recipients">{t('field_recipients')}</FieldLabel>
              <div className="flex items-center gap-2">
                <Mail className="size-4 text-muted-foreground" />
                <Input id="send-recipients" value={recipients} placeholder="finance@acme.com" onChange={(e) => setRecipients(e.target.value)} />
              </div>
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor="send-url">{t(`field_url_${kind}`)}</FieldLabel>
              <Input id="send-url" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
              <FieldDescription>{t('url_hint')}</FieldDescription>
            </Field>
          )}
          {formError ? <FieldError>{formError}</FieldError> : null}
          <Button onClick={() => void add()}>{t('add')}</Button>
          <span className="block text-xs text-muted-foreground">{t('admin_only')}</span>
        </div>
      </DialogContent>
    </Dialog>
  );

  return { items, manager };
}
