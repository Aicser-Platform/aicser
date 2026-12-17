'use client';

/**
 * Settings › Data access › Who has access: a periodic access review in one screen. Every member with
 * their organization role, projects, connection grants, API keys, two-step sign-in and last activity —
 * flagging admins, people inactive for 90 days and missing two-step sign-in — then everything that reaches
 * outside the organization (public links, embeds, partner data shares, API keys, organization agents).
 * Changes happen where they belong: roles in Team, rules on each connection, shares on their own tab.
 */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Textarea } from '@/components/aicser-ui/textarea';
import { notify } from '@/lib/ui/notify';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Stat } from '@/components/aicser-ui/description-list';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { fetchApi } from '@/utils/api';
import { useProjectStore } from '@/stores/useProjectStore';

type Person = {
  user_id: string; name: string | null; email: string; org_role: string | null; projects: number; source_grants: number;
  api_keys: number; two_step: boolean; last_active: string | null; flags: string[];
};
type Link = { id: string; title?: string | null; name?: string | null; recipient?: string | null; expires_at?: string | null;
  view_count?: number; access_count?: number; last_viewed_at?: string | null; last_accessed_at?: string | null; password?: boolean };
type Review = {
  people: Person[];
  outside: { public_links?: Link[]; data_shares?: Link[]; embeds?: number; org_agents?: { id: string; name: string; status: string }[]; api_keys?: number };
  totals: { members?: number; admins?: number; inactive_90d?: number; no_two_step?: number };
  last_review?: { at: string | null; days_ago: number | null; due: boolean; every_days: number; notes?: string | null };
};

/** Sign off this review: who reviewed, when, what they changed. It is kept in the audit log as the evidence an auditor
 * asks for each quarter (SOC 2 CC6.2). */
function ReviewSignOff({ last, onDone }: { last: NonNullable<Review['last_review']>; onDone: () => void }) {
  const t = useTranslations('governance');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [changes, setChanges] = useState('0');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await fetchApi('/api/governance/access-review/complete', { method: 'POST', body: JSON.stringify({ notes, changes: Number(changes) || 0 }) });
      notify.success(t('review_signed'));
      setOpen(false);
      onDone();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err));
    }
    setSaving(false);
  };
  const status = last.at
    ? t('review_last', { date: new Date(last.at).toLocaleDateString(locale, { dateStyle: 'medium' }), days: last.days_ago ?? 0 })
    : t('review_never');
  return (
    <Alert variant={last.due ? 'warning' : 'success'} title={status}
      action={!open ? <Button size="sm" onClick={() => setOpen(true)}>{t('review_mark_done')}</Button> : undefined}>
      {last.due ? <span>{t('review_due', { days: last.every_days })}</span> : null}
      {open ? (
        <div className="mt-2 flex flex-col gap-2">
          <Textarea rows={2} placeholder={t('review_notes')} aria-label={t('review_notes')} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">{t('review_changes')}
              <Input type="number" min={0} className="w-24" value={changes} onChange={(e) => setChanges(e.target.value)} />
            </label>
            <Button size="sm" disabled={saving} onClick={() => void save()}>{t('review_sign')}</Button>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => setOpen(false)}>{t('review_cancel')}</Button>
          </div>
        </div>
      ) : null}
    </Alert>
  );
}

const PEOPLE_PAGE = 25;

function flagBadge(flag: string): { variant: 'outline' | 'warning' | 'destructive'; className?: string } {
  if (flag === 'account_off') return { variant: 'destructive' };
  if (flag === 'inactive_90d') return { variant: 'outline' };
  if (flag === 'no_two_step') return { variant: 'warning', className: 'bg-orange-500/15 text-orange-700 dark:text-orange-300' };
  return { variant: 'warning' };
}

function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (n: number) => void }) {
  const t = useTranslations('governance');
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-end gap-2 pt-2">
      <span className="text-sm text-muted-foreground">{t('pager_range', { from, to, total })}</span>
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>{t('pager_previous')}</Button>
      <Button variant="outline" size="sm" disabled={page >= last} onClick={() => onPage(page + 1)}>{t('pager_next')}</Button>
    </div>
  );
}

type Why = { found: boolean; reason?: string; name?: string; project?: string | null; can?: boolean;
  reasons?: { kind: string; text: string; change: string | null }[]; notes?: string[] };

/** Read a pasted Aicser address as what it points to: a dashboard, chart, data source or app, and its id. */
export function itemFromLink(link: string): { kind: string; id: string } | null {
  const s = link.trim();
  const id = '([0-9a-fA-F-]{36})';
  const rules: [RegExp, string][] = [
    [new RegExp(`/dashboards[^?#]*\\?(?:[^#]*&)?id=${id}`), 'dashboard'],
    [new RegExp(`/dashboards?/${id}`), 'dashboard'], [new RegExp(`[?&]dashboard=${id}`), 'dashboard'],
    [new RegExp(`[?&]chart=${id}`), 'chart'], [new RegExp(`/charts?/${id}`), 'chart'],
    [new RegExp(`/data/sources/${id}`), 'data_source'], [new RegExp(`[?&](?:source|data_source)=${id}`), 'data_source'],
    [new RegExp(`[?&]app=${id}`), 'app'], [new RegExp(`/apps/${id}`), 'app'],
  ];
  for (const [re, kind] of rules) {
    const m = s.match(re);
    if (m) return { kind, id: m[1] };
  }
  return null;
}

/** Why can this person open it? Pick someone, paste a link to a dashboard, chart, data source or app. */
function WhyAccess({ people }: { people: Person[] }) {
  const t = useTranslations('governance');
  const [person, setPerson] = useState('');
  const [link, setLink] = useState('');
  const [out, setOut] = useState<Why | null>(null);
  const [busy, setBusy] = useState(false);
  const item = itemFromLink(link);
  const ask = async () => {
    if (!item || !person) return;
    setBusy(true);
    try {
      setOut(await fetchApi<Why>(`/api/governance/why?kind=${item.kind}&resource_id=${item.id}&person_id=${encodeURIComponent(person)}`));
    } catch (e) { notify.error(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-sm font-medium">{t('why_title')}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect className="w-56" aria-label={t('why_person')} value={person} onChange={(e) => { setPerson(e.target.value); setOut(null); }}>
          <NativeSelectOption value="">{t('why_person')}</NativeSelectOption>
          {people.map((p) => <NativeSelectOption key={p.user_id} value={p.user_id}>{p.name || p.email}</NativeSelectOption>)}
        </NativeSelect>
        <Input className="min-w-64 flex-1" placeholder={t('why_link')} aria-label={t('why_link')} value={link}
          onChange={(e) => { setLink(e.target.value); setOut(null); }} />
        <Button size="sm" disabled={busy || !item || !person} onClick={() => void ask()}>{t('why_ask')}</Button>
      </div>
      {link && !item ? <p className="m-0 text-xs text-muted-foreground">{t('why_link_unknown')}</p> : null}
      {out ? (out.found ? (
        <div className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
          <span className="font-medium">{out.can ? t('why_can', { name: out.name ?? '' }) : t('why_cannot', { name: out.name ?? '' })}</span>
          <ul className="m-0 flex list-disc flex-col gap-0.5 ps-5">
            {(out.reasons ?? []).map((r, i) => (
              <li key={i}>{r.text}{r.change ? <span className="text-muted-foreground"> {r.change}</span> : null}</li>
            ))}
          </ul>
          {(out.notes ?? []).map((n, i) => <p key={i} className="m-0 text-xs text-muted-foreground">{n}</p>)}
        </div>
      ) : <p className="m-0 text-sm text-muted-foreground">{out.reason}</p>) : null}
    </section>
  );
}

export function AccessReviewTab() {
  const t = useTranslations('governance');
  const locale = useLocale();
  const router = useRouter();
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [show, setShow] = useState<'all' | 'flagged'>('all');
  const [peoplePage, setPeoplePage] = useState(1);
  const q = useQuery({
    queryKey: ['governance', 'access-review', projectId],
    queryFn: () => fetchApi<Review>(`/api/governance/access-review${projectId ? `?project_id=${encodeURIComponent(String(projectId))}` : ''}`),
  });
  const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium' }) : '—');

  if (q.isPending) {
    return (
      <AicserUi>
        <div className="flex flex-col gap-3">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-8" />)}</div>
      </AicserUi>
    );
  }
  if (q.isError || !q.data) {
    return (
      <AicserUi>
        <Alert variant="warning" title={t('review_unavailable')} />
      </AicserUi>
    );
  }
  const { totals, outside } = q.data;
  const role = (r: string | null) => (r ? t(`role_${r}` as never) : '—');
  const people = (q.data.people ?? []).filter((p) => show === 'all' || p.flags.some((f) => f !== 'admin'));
  const paged = people.length > PEOPLE_PAGE;
  const pages = Math.max(1, Math.ceil(people.length / PEOPLE_PAGE));
  const page = Math.min(peoplePage, pages);
  const peopleRows = paged ? people.slice((page - 1) * PEOPLE_PAGE, page * PEOPLE_PAGE) : people;
  const publicLinks = outside.public_links ?? [];
  const dataShares = outside.data_shares ?? [];

  return (
    <AicserUi>
      <div className="flex flex-col gap-5">
        {q.data.last_review ? <ReviewSignOff last={q.data.last_review} onDone={() => void q.refetch()} /> : null}
        <div className="flex flex-wrap gap-6">
          <Stat label={t('review_members')} value={totals.members ?? 0} />
          <Stat label={t('review_admins')} value={totals.admins ?? 0} />
          <Stat
            label={t('review_no_two_step')}
            value={<span className={totals.no_two_step ? 'text-amber-600' : undefined}>{totals.no_two_step ?? 0}</span>}
          />
          <Stat label={t('review_inactive')} value={totals.inactive_90d ?? 0} />
          <Stat label={t('review_public_links')} value={publicLinks.length} />
          <Stat label={t('review_partner_shares')} value={dataShares.length} />
        </div>

        <WhyAccess people={q.data.people ?? []} />
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="m-0 text-sm font-medium">{t('review_people')}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Segmented<'all' | 'flagged'>
                size="sm"
                label={t('review_people')}
                value={show}
                onChange={(v) => { setShow(v); setPeoplePage(1); }}
                options={[
                  { value: 'all', label: t('review_show_all') },
                  { value: 'flagged', label: t('review_show_flagged') },
                ]}
              />
              <Button size="sm" variant="outline" onClick={() => router.push('/settings?tab=team')}>{t('review_manage_team')}</Button>
            </div>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('review_col_person')}</TableHead>
                <TableHead>{t('review_col_role')}</TableHead>
                <TableHead className="text-right">{t('review_col_projects')}</TableHead>
                <TableHead className="text-right">{t('review_col_grants')}</TableHead>
                <TableHead className="text-right">{t('review_col_keys')}</TableHead>
                <TableHead>{t('review_col_last')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {peopleRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="whitespace-normal">
                    <Empty description={t('review_nobody_flagged')} />
                  </TableCell>
                </TableRow>
              ) : peopleRows.map((p) => (
                <TableRow key={p.user_id}>
                  <TableCell className="whitespace-normal">
                    <span>{p.name || p.email}</span>
                    {p.name ? <span className="block text-xs text-muted-foreground">{p.email}</span> : null}
                  </TableCell>
                  <TableCell>{role(p.org_role)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.projects}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.source_grants}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.api_keys}</TableCell>
                  <TableCell>{when(p.last_active)}</TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="inline-flex flex-wrap gap-1">
                      {p.flags.map((f) => {
                        const badge = flagBadge(f);
                        return <Badge key={f} variant={badge.variant} className={badge.className}>{t(`flag_${f}` as never)}</Badge>;
                      })}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {paged ? <Pager page={page} pageSize={PEOPLE_PAGE} total={people.length} onPage={setPeoplePage} /> : null}
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="m-0 text-sm font-medium">{t('review_outside')}</h3>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <p className="m-0 text-sm text-muted-foreground">{t('review_public_links')}</p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('review_col_name')}</TableHead>
                    <TableHead>{t('review_col_expires')}</TableHead>
                    <TableHead>{t('review_col_password')}</TableHead>
                    <TableHead className="text-right">{t('review_col_views')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {publicLinks.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="whitespace-normal text-center text-muted-foreground">{t('review_none')}</TableCell>
                    </TableRow>
                  ) : publicLinks.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="whitespace-normal">{l.title || '—'}</TableCell>
                      <TableCell>{l.expires_at ? when(l.expires_at) : <Badge variant="warning">{t('review_never')}</Badge>}</TableCell>
                      <TableCell>{l.password ? t('yes') : t('no')}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.view_count}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-col gap-1">
              <p className="m-0 text-sm text-muted-foreground">{t('review_partner_shares')}</p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('review_col_name')}</TableHead>
                    <TableHead>{t('review_col_recipient')}</TableHead>
                    <TableHead>{t('review_col_expires')}</TableHead>
                    <TableHead>{t('review_col_last_used')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dataShares.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="whitespace-normal text-center text-muted-foreground">{t('review_none')}</TableCell>
                    </TableRow>
                  ) : dataShares.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="whitespace-normal">{l.name}</TableCell>
                      <TableCell className="whitespace-normal">{l.recipient}</TableCell>
                      <TableCell>{l.expires_at ? when(l.expires_at) : <Badge variant="warning">{t('review_never')}</Badge>}</TableCell>
                      <TableCell>{when(l.last_accessed_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="m-0 text-sm text-muted-foreground">
              {t('review_other_outside', { embeds: outside.embeds ?? 0, keys: outside.api_keys ?? 0, agents: outside.org_agents?.length ?? 0 })}
            </p>
          </div>
        </section>
      </div>
    </AicserUi>
  );
}
