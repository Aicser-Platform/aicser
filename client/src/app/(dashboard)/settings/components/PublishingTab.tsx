'use client';

import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { approveShareLink, declineShareLink, organizationShareLinks, turnShareLinkOff, type ShareLink } from '@/services/shareLinks';
import { useTranslations } from 'next-intl';
import { FeatureGate } from '@/ee';
import { AicserUi, AicserUiInline } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Field, FieldContent, FieldLabel } from '@/components/aicser-ui/field';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Switch } from '@/components/aicser-ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify } from '@/lib/ui/notify';
import { InfoHint } from '@/components/ui/InfoHint';
import { fetchApi } from '@/utils/api';
import { friendlyError } from '@/utils/friendlyError';

type Policy = { public: 'off' | 'approval' | 'members'; expiry_days: number | null; second_approver: boolean };
/** Download links of Drive exports (Enterprise): anyone with the address can download, so they follow these rules too. */
type DriveLinkRow = {
  id: string; name: string; owner: string | null; status: 'pending' | 'active' | 'expired';
  review: { allowed: boolean; reason: string | null; approvers: string[] };
};
const driveLinks = () => fetchApi<{ links: DriveLinkRow[] }>('/api/drives/publishing').then((r) => r.links ?? []).catch(() => [] as DriveLinkRow[]);
const decideDriveLink = (id: string, verdict: 'approve' | 'decline' | 'off') =>
  fetchApi(`/api/drives/publishing/${encodeURIComponent(id)}`, post({ verdict }));
const post = (body?: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });

function ExpiryDays({ days, onCommit }: { days: number | null; onCommit: (v: number | null) => void }) {
  const t = useTranslations('settings');
  const [value, setValue] = useState<number | null>(days);
  return (
    <NumberInput
      aria-label={t('publishing_expiry_label')}
      value={value}
      min={1}
      max={3650}
      placeholder={t('publishing_expiry_never')}
      className="w-40"
      onChange={setValue}
      onBlur={(e) => {
        // Same as the old InputNumber blur: empty or 0 becomes null, otherwise the number.
        const v = Number(e.currentTarget.value) || null;
        if (v !== days) onCommit(v);
      }}
    />
  );
}

/** Who may publish outside the organization, for how long, and the off switch. */
export default function PublishingTab() {
  const t = useTranslations('settings');
  const message = notify;
  const qc = useQueryClient();
  const policy = useQuery({ queryKey: ['publishing-policy'], queryFn: () => fetchApi<Policy>('/api/feed/publishing/policy') });

  const save = async (next: Partial<Policy>) => {
    const body = { public: policy.data?.public ?? 'approval', expiry_days: policy.data?.expiry_days ?? null, second_approver: policy.data?.second_approver ?? false, ...next };
    await fetchApi('/api/feed/publishing/policy', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    void qc.invalidateQueries({ queryKey: ['publishing-policy'] });
    message.success(t('publishing_saved'));
  };
  const takeDown = async () => {
    const taken = await fetchApi<{ posts: string[]; dashboards: string[]; links?: string[]; others?: number }>('/api/feed/publishing/take-down', post());
    message.open({ type: 'success', key: 'taken-down', duration: 12, content: (
      <span>
        {t('publishing_taken_down', { count: taken.posts.length + taken.dashboards.length + (taken.links?.length ?? 0) + (taken.others ?? 0) })}{' '}
        <AicserUiInline>
          <Button variant="ghost" size="sm" onClick={() => { void fetchApi('/api/feed/publishing/take-down/undo', post()); message.destroy('taken-down'); }}>
            {t('publishing_undo')}
          </Button>
        </AicserUiInline>
      </span>
    ) });
  };

  return (
    <AicserUi>
      <div className="flex max-w-xl flex-col gap-5">
        <Field>
          <FieldLabel>
            {t('publishing_public_label')}
            <InfoHint text={t('publishing_public_tip')} />
          </FieldLabel>
          <Segmented<Policy['public']>
            label={t('publishing_public_label')}
            value={policy.data?.public ?? 'approval'}
            onChange={(v) => void save({ public: v })}
            options={[
              { value: 'off', label: t('publishing_mode_off') },
              { value: 'approval', label: t('publishing_mode_approval') },
              { value: 'members', label: t('publishing_mode_members') },
            ]}
          />
        </Field>
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="pub-second">
              {t('publishing_second_label')}
              <InfoHint text={t('publishing_second_tip')} />
            </FieldLabel>
          </FieldContent>
          <FeatureGate
            feature="compliance"
            fallback={(
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Switch checked={false} disabled aria-label={t('publishing_second_label')} />
                  </span>
                </TooltipTrigger>
                <TooltipContent>{t('enterprise_only_second_approver')}</TooltipContent>
              </Tooltip>
            )}
          >
            <Switch
              id="pub-second"
              checked={policy.data?.second_approver ?? false}
              onCheckedChange={(v) => void save({ second_approver: v })}
              aria-label={t('publishing_second_label')}
            />
          </FeatureGate>
        </Field>
        <Field>
          <FieldLabel htmlFor="pub-expiry">{t('publishing_expiry_label')}</FieldLabel>
          <ExpiryDays key={String(policy.data?.expiry_days ?? '')} days={policy.data?.expiry_days ?? null} onCommit={(v) => void save({ expiry_days: v })} />
        </Field>
        <div className="flex items-center gap-2">
          <Button variant="destructive" onClick={() => void takeDown()}>{t('publishing_take_down')}</Button>
          <InfoHint text={t('publishing_take_down_tip')} />
        </div>
        <ShareLinksList />
      </div>
    </AicserUi>
  );
}

/** Every link that is on or waiting: where the organization's work can be opened from. */
function ShareLinksList() {
  const t = useTranslations('share_links');
  const message = notify;
  const qc = useQueryClient();
  const links = useQuery({ queryKey: ['share-links'], queryFn: organizationShareLinks, retry: false });
  const drives = useQuery({ queryKey: ['share-links', 'drives'], queryFn: driveLinks, retry: false });
  const act = async (action: Promise<unknown>) => {
    try {
      await action;
      void qc.invalidateQueries({ queryKey: ['share-links'] });
    } catch (e) {
      message.error(friendlyError(e, t('save_failed')));
    }
  };
  const rows = links.data ?? [];
  const driveRows = drives.data ?? [];
  if (rows.length === 0 && driveRows.length === 0) return null;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('links_title')}</TableHead>
          <TableHead>{t('who')}</TableHead>
          <TableHead className="text-right">{t('views_title')}</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r: ShareLink) => (
          <TableRow key={r.id}>
            <TableCell className="whitespace-normal">
              <a href={`/s/${r.slug}`} target="_blank" rel="noopener noreferrer" className="underline">{r.title || r.slug}</a>
            </TableCell>
            <TableCell>
              {r.status === 'pending' ? <Badge variant="warning">{t('waiting')}</Badge> : t(r.access === 'public' ? 'who_public' : 'who_organization')}
            </TableCell>
            <TableCell className="text-right tabular-nums">{r.view_count}</TableCell>
            <TableCell>
              <div className="flex items-center justify-end gap-1">
                {r.status === 'pending' ? (
                  r.review?.can_approve ? (
                    <Button variant="ghost" size="sm" onClick={() => void act(approveShareLink(r.id))}>{t('approve')}</Button>
                  ) : (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex">
                          <Button variant="ghost" size="sm" disabled>{t('approve')}</Button>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{t('own_link_tip', { names: r.review?.approvers.join(', ') ?? '' })}</TooltipContent>
                    </Tooltip>
                  )
                ) : null}
                {r.status === 'pending' && r.review?.can_approve ? (
                  <Button variant="destructive" size="sm" onClick={() => void act(declineShareLink(r.id))}>{t('decline')}</Button>
                ) : (
                  <Button variant="destructive" size="sm" onClick={() => void act(turnShareLinkOff(r.id))}>{t('turn_off')}</Button>
                )}
              </div>
            </TableCell>
          </TableRow>
        ))}
        {driveRows.map((r) => (
          <TableRow key={`drive-${r.id}`}>
            <TableCell className="whitespace-normal">
              <a href="/drives" className="underline">{r.name}</a>
              <span className="text-muted-foreground"> · {t('drive_download')}{r.owner ? ` · ${r.owner}` : ''}</span>
            </TableCell>
            <TableCell>
              {r.status === 'pending' ? <Badge variant="warning">{t('waiting')}</Badge>
                : r.status === 'expired' ? <Badge variant="outline">{t('expired')}</Badge> : t('who_public')}
            </TableCell>
            <TableCell className="text-right text-muted-foreground">–</TableCell>
            <TableCell>
              <div className="flex items-center justify-end gap-1">
                {r.status === 'pending' ? (
                  r.review.allowed ? (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => void act(decideDriveLink(r.id, 'approve'))}>{t('approve')}</Button>
                      <Button variant="destructive" size="sm" onClick={() => void act(decideDriveLink(r.id, 'decline'))}>{t('decline')}</Button>
                    </>
                  ) : (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex">
                          <Button variant="ghost" size="sm" disabled>{t('approve')}</Button>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{t('own_link_tip', { names: r.review.approvers.join(', ') })}</TooltipContent>
                    </Tooltip>
                  )
                ) : (
                  <Button variant="destructive" size="sm" onClick={() => void act(decideDriveLink(r.id, 'off'))}>{t('turn_off')}</Button>
                )}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
