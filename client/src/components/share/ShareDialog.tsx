'use client';

import React, { useEffect, useState } from 'react';
import { Copy, ExternalLink, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { RadioGroup, RadioGroupItem } from '@/components/aicser-ui/radio-group';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { notify as message } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import {
  approveShareLink,
  daysLeft,
  getMyReferral,
  getShareLink,
  saveShareLink,
  shareEmbedCode,
  shareUrl,
  turnShareLinkOff,
  turnShareLinkOn,
  type ShareAccess,
  type ShareKind,
  type ShareLink,
  type ShareLinkSettings,
} from '@/services/shareLinks';
import { plainError } from '@/lib/ui/plainError';

const EXPIRY_DAYS = [7, 30, 90];

type Who = 'me' | ShareAccess;

const whoOf = (link: ShareLink | null): Who => (!link || link.status === 'off' ? 'me' : link.access);

const currentSettings = (
  link: ShareLink | null,
  access: ShareAccess,
  snapshot?: Record<string, unknown>,
): ShareLinkSettings => ({
  access,
  live_data: link?.live_data ?? false,
  discoverable: link?.discoverable ?? false,
  expires_in_days: daysLeft(link?.expires_at),
  allowed_domains: link?.allowed_domains ?? [],
  ...(snapshot ? { snapshot } : {}),
});

function DomainTags({
  value,
  onChange,
  placeholder,
  ariaLabel,
  disabled,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const commit = (raw: string) => {
    const parts = raw.split(/[,\s]+/).map((part) => part.trim()).filter(Boolean);
    if (!parts.length) return;
    onChange(Array.from(new Set([...value, ...parts])));
    setDraft('');
  };
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-lg border px-2 py-1">
      {value.map((item) => (
        <Badge key={item} variant="secondary">
          {item}
          <button type="button" aria-label={item} disabled={disabled} onClick={() => onChange(value.filter((entry) => entry !== item))}>
            <X className="size-3" />
          </button>
        </Badge>
      ))}
      <input
        className="h-7 min-w-0 flex-1 border-0 bg-transparent text-sm outline-none"
        disabled={disabled}
        value={draft}
        placeholder={value.length ? '' : placeholder}
        aria-label={ariaLabel}
        onChange={(e) => {
          if (/[,\s]$/.test(e.target.value)) commit(e.target.value);
          else setDraft(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(draft);
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => commit(draft)}
      />
    </div>
  );
}

/**
 * One place to share a chart or dashboard: choose who can open it, and the link is ready to send.
 * The link never changes, so options can change after it has gone out.
 */
export function ShareDialog({
  open,
  onClose,
  kind,
  resourceId,
  title,
  snapshot,
  onAdvancedEmbed,
}: {
  open: boolean;
  onClose: () => void;
  kind: ShareKind;
  resourceId: string | null;
  title: string;
  snapshot?: Record<string, unknown>;
  onAdvancedEmbed?: () => void;
}) {
  const t = useTranslations('share_links');
  const [link, setLink] = useState<ShareLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [password, setPassword] = useState('');
  const policy = useQuery({
    queryKey: ['publishing-policy'],
    queryFn: () => fetchApi<{ public?: string }>('/api/feed/publishing/policy'),
    enabled: open,
  });
  const referral = useQuery({
    queryKey: ['my-referral'],
    queryFn: getMyReferral,
    enabled: open,
  });
  const publicOff = policy.data?.public === 'off';
  const supportsLive = kind === 'chart' || kind === 'dashboard';

  useEffect(() => {
    if (!open || !resourceId) return;
    setLoading(true);
    getShareLink(kind, resourceId)
      .then(setLink)
      .catch((e) => message.error(plainError(e, t('save_failed'))))
      .finally(() => setLoading(false));
  }, [open, kind, resourceId, t]);

  const run = async (action: () => Promise<ShareLink>) => {
    setSaving(true);
    try {
      setLink(await action());
    } catch (e) {
      message.error(plainError(e, t('save_failed')));
    } finally {
      setSaving(false);
    }
  };

  const change = (patch: Partial<ShareLinkSettings>) =>
    run(() => saveShareLink(kind, resourceId as string, title, { ...currentSettings(link, link?.access ?? 'organization', snapshot), ...patch }));

  const setWho = (who: Who) => {
    if (who === 'me') {
      if (link) void run(() => turnShareLinkOff(link.id));
      return;
    }
    void run(() => saveShareLink(kind, resourceId as string, title, currentSettings(link, who, snapshot)));
  };

  const approveHere = (id: string) => run(async () => {
    await approveShareLink(id);
    return (await getShareLink(kind, resourceId as string)) as ShareLink;
  });

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    message.success(t('copied'));
  };

  const turnOff = async () => {
    if (!link) return;
    const { id } = link;
    await run(() => turnShareLinkOff(id));
    message.open({
      key: 'share-off',
      type: 'success',
      duration: 8,
      content: (
        <AicserUiInline>
          {t('turned_off')}{' '}
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              message.destroy('share-off');
              void run(() => turnShareLinkOn(id));
            }}
          >
            {t('undo')}
          </Button>
        </AicserUiInline>
      ),
    });
  };

  const who = whoOf(link);
  const ready = link && who !== 'me';
  const pending = link?.status === 'pending';
  const activeRef = link?.access === 'public' ? (link.referral_code ?? referral.data?.referral_code ?? null) : null;
  const url = ready ? shareUrl(link.slug, activeRef) : '';
  const inviteUrl = referral.data?.referral_code && typeof window !== 'undefined'
    ? `${window.location.origin}/login?mode=signup&ref=${encodeURIComponent(referral.data.referral_code)}`
    : '';
  const expiryValue = link?.expires_at ? 'keep' : 'never';

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title', { name: title })}</DialogTitle>
        </DialogHeader>
        {open ? (loading ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-40" />
          </div>
        ) : (
          <div className="flex w-full flex-col gap-4">
            <div>
              <span className="font-medium">{t('who')}</span>
              <NativeSelect
                className="mt-1 w-full"
                value={who}
                disabled={saving}
                aria-label={t('who')}
                onChange={(e) => setWho(e.target.value as Who)}
              >
                <NativeSelectOption value="me">{t('who_me')}</NativeSelectOption>
                <NativeSelectOption value="organization">{t('who_organization')}</NativeSelectOption>
                <NativeSelectOption value="public" disabled={publicOff}>{publicOff ? t('who_public_off') : t('who_public')}</NativeSelectOption>
              </NativeSelect>
            </div>

            {pending && link ? (
              <Alert
                variant="info"
                title={link.review?.approvers?.length
                  ? t('pending_with', { names: link.review.approvers.join(', ') })
                  : t('pending')}
                action={link.review?.can_approve ? (
                  <Button size="sm" disabled={saving} onClick={() => void approveHere(link.id)}>
                    {saving ? <Spinner /> : null}
                    {t('approve')}
                  </Button>
                ) : undefined}
              />
            ) : null}

            {ready && link ? (
              <>
                <div className="flex items-center gap-2">
                  <Input readOnly value={url} aria-label={t('link')} onFocus={(e) => e.target.select()} />
                  <Button disabled={pending} onClick={() => void copy(url)}>
                    <Copy />
                    {t('copy')}
                  </Button>
                  <Button variant="outline" disabled={pending} asChild>
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      <ExternalLink />
                      {t('preview')}
                    </a>
                  </Button>
                </div>
                <p className="m-0 text-sm text-muted-foreground">{t('views', { count: link.view_count })}</p>

                <Accordion type="multiple">
                  <AccordionItem value="options">
                    <AccordionTrigger>{t('options')}</AccordionTrigger>
                    <AccordionContent>
                      <div className="flex flex-col gap-4">
                        {supportsLive ? (
                          <div>
                            <span className="font-medium">{t('data')}</span>
                            <RadioGroup
                              className="mt-1"
                              value={link.live_data ? 'live' : 'saved'}
                              disabled={saving}
                              onValueChange={(value) => void change({ live_data: value === 'live' })}
                            >
                              <RadioGroupItem value="saved">{t('data_saved')}</RadioGroupItem>
                              <RadioGroupItem value="live">{t('data_live')}</RadioGroupItem>
                            </RadioGroup>
                          </div>
                        ) : null}
                        {link.access === 'public' && !link.has_password ? (
                          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                            <input
                              type="checkbox"
                              className="mt-1"
                              checked={Boolean(link.discoverable)}
                              disabled={saving}
                              onChange={(e) => void change({ discoverable: e.target.checked })}
                            />
                            <span>
                              <span className="block font-medium">{t('discover_label')}</span>
                              <span className="block text-xs text-muted-foreground">{t('discover_hint')}</span>
                            </span>
                          </label>
                        ) : null}
                        <div>
                          <span className="font-medium">{t('expires')}</span>
                          <NativeSelect
                            className="mt-1 w-full"
                            value={expiryValue}
                            disabled={saving}
                            aria-label={t('expires')}
                            onChange={(e) => {
                              const value = e.target.value;
                              if (value !== 'keep') void change({ expires_in_days: value === 'never' ? null : Number(value) });
                            }}
                          >
                            {link.expires_at ? (
                              <NativeSelectOption value="keep">{new Date(link.expires_at).toLocaleDateString()}</NativeSelectOption>
                            ) : null}
                            <NativeSelectOption value="never">{t('expires_never')}</NativeSelectOption>
                            {EXPIRY_DAYS.map((d) => (
                              <NativeSelectOption key={d} value={String(d)}>{t('expires_days', { count: d })}</NativeSelectOption>
                            ))}
                          </NativeSelect>
                        </div>
                        <div>
                          <span className="font-medium">{t('password')}</span>
                          <div className="mt-1 flex items-center gap-2">
                            <Input
                              type="password"
                              value={password}
                              aria-label={t('password')}
                              placeholder={link.has_password ? t('password_set') : t('password_none')}
                              onChange={(e) => setPassword(e.target.value)}
                            />
                            <Button
                              variant="outline"
                              disabled={saving || password.length < 4}
                              onClick={() => void change({ password }).then(() => setPassword(''))}
                            >
                              {t('password_save')}
                            </Button>
                            {link.has_password ? (
                              <Button variant="outline" disabled={saving} onClick={() => void change({ clear_password: true })}>
                                {t('password_remove')}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <Button variant="link" className="justify-start px-0 text-destructive" onClick={() => void turnOff()}>
                          {t('turn_off')}
                        </Button>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="embed">
                    <AccordionTrigger>{t('embed')}</AccordionTrigger>
                    <AccordionContent>
                      <div className="flex flex-col gap-3">
                        <Textarea readOnly rows={4} value={shareEmbedCode(link.slug, title)} aria-label={t('embed')} />
                        <div className="flex flex-wrap gap-2">
                          <Button variant="outline" onClick={() => void copy(shareEmbedCode(link.slug, title))}>
                            <Copy />
                            {t('copy_code')}
                          </Button>
                          {onAdvancedEmbed ? (
                            <Button variant="link" onClick={onAdvancedEmbed}>
                              {t('embed_advanced')}
                            </Button>
                          ) : null}
                        </div>
                        <div>
                          <span className="font-medium">{t('sites')}</span>
                          <div className="mt-1">
                            <DomainTags
                              value={link.allowed_domains}
                              disabled={saving}
                              placeholder={t('sites_any')}
                              ariaLabel={t('sites')}
                              onChange={(domains) => void change({ allowed_domains: domains })}
                            />
                          </div>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </>
            ) : null}
            {inviteUrl ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-xs font-medium">{t('invite_friend_title')}</p>
                  <p className="m-0 text-xs text-muted-foreground">
                    {t('invite_friend_desc', { credits: referral.data?.reward_per_activation ?? 25 })}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => void copy(inviteUrl)}>
                  <Copy />
                  {t('copy_invite')}
                </Button>
              </div>
            ) : null}
          </div>
        )) : null}
      </DialogContent>
    </Dialog>
  );
}

export default ShareDialog;
