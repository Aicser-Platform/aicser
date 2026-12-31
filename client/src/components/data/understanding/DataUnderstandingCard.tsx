'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { GitBranch, History, ListChecks, MessageSquare, RefreshCw, ShieldCheck, Sparkles, Table2, Waypoints } from 'lucide-react';
import {
  acceptUnderstanding,
  addSuggestedCheck,
  getUnderstanding,
  runUnderstanding,
  type SuggestedCheck,
  type Understanding,
} from '@/api/understanding';
import { updateRelationship } from '@/api/dataModel';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { notify } from '@/lib/ui/notify';
import { plainError } from '@/lib/ui/plainError';

const POLL_MS = 3000;
/** A connection just made: the pass is queued a moment later, so wait for it rather than say "not checked". */
const EXPECT_FOR_MS = 90_000;
const SHOWN_DESCRIPTIONS = 8;

export const understandingKey = (id: string) => ['data-understanding', id] as const;

function Section({ icon, title, children, action }: { icon: React.ReactNode; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5 border-t pt-3 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground [&_svg]:size-4" aria-hidden="true">{icon}</span>
        <h3 className="m-0 flex-1 text-sm font-medium">{title}</h3>
        {action}
      </div>
      <div className="pl-6 text-sm text-muted-foreground">{children}</div>
    </section>
  );
}

/** What Aicser understood about a connection, in one place: how its tables connect (each checked against the
 * data), the starter metrics, personal data, what it inherited, and suggestions to accept. Shown after
 * connecting or uploading and on the connection's overview. */
export function DataUnderstandingCard({ dataSourceId, justAdded = false, onOpenMetrics }: {
  dataSourceId: string;
  /** Opened right after connecting: keeps polling until the first pass lands. */
  justAdded?: boolean;
  onOpenMetrics?: () => void;
}) {
  const t = useTranslations('data_understanding');
  const router = useRouter();
  const qc = useQueryClient();
  const [expecting, setExpecting] = useState(justAdded);
  useEffect(() => {
    if (!justAdded) return undefined;
    const timer = window.setTimeout(() => setExpecting(false), EXPECT_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [justAdded]);
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<Set<string> | null>(null);

  const query = useQuery({
    queryKey: understandingKey(dataSourceId),
    queryFn: () => getUnderstanding(dataSourceId),
    refetchInterval: (q) => {
      const u = q.state.data?.understanding;
      if (u?.status === 'working') return POLL_MS;
      if (!u?.finished_at && expecting) return POLL_MS;
      return false;
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: understandingKey(dataSourceId) });
  const fail = (e: unknown) => notify.error(plainError(e));

  const run = useMutation({ mutationFn: () => runUnderstanding(dataSourceId), onSuccess: refresh, onError: fail });
  const accept = useMutation({
    mutationFn: (body: Parameters<typeof acceptUnderstanding>[1]) => acceptUnderstanding(dataSourceId, body),
    onSuccess: (res) => {
      if (res.accepted) notify.success(t('descriptions_saved', { count: res.accepted }));
      setPicked(null);
      void refresh();
    },
    onError: fail,
  });
  const toggleJoin = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => updateRelationship(dataSourceId, id, { is_active: on }),
    onSuccess: () => {
      void refresh();
      void qc.invalidateQueries({ queryKey: ['semantic', dataSourceId, 'relationships'] });
    },
    onError: fail,
  });
  const addCheck = useMutation({
    mutationFn: async ({ check, index }: { check: SuggestedCheck; index: number }) => {
      await addSuggestedCheck(dataSourceId, check);
      await acceptUnderstanding(dataSourceId, { checks_done: [index] });
    },
    onSuccess: () => {
      notify.success(t('check_added'));
      void refresh();
    },
    onError: fail,
  });

  const u: Understanding | undefined = query.data?.understanding;
  const canEdit = query.data?.can_edit ?? false;
  const waiting = u?.status === 'working' || (!u?.finished_at && expecting);

  const header = (
    <div className="flex items-center gap-2">
      <Sparkles className="size-4 text-muted-foreground" aria-hidden="true" />
      <h2 className="m-0 flex-1 text-base font-semibold">{t('title')}</h2>
      {canEdit && !waiting ? (
        <Button size="sm" variant="ghost" onClick={() => run.mutate()} disabled={run.isPending}>
          <RefreshCw /> {t('run')}
        </Button>
      ) : null}
    </div>
  );

  if (query.isLoading) return null;
  if (query.isError) return null; // the rest of the page still works; nothing to say here

  if (waiting || !u?.finished_at) {
    return (
      <Card className="page-section-card">
        <CardContent className="flex flex-col gap-2">
          {header}
          <p className="m-0 flex items-center gap-2 text-sm text-muted-foreground">
            {waiting ? <><Spinner /> {t('working')}</> : u?.status === 'failed' ? t('failed') : t('not_yet')}
          </p>
        </CardContent>
      </Card>
    );
  }

  const descriptions = Object.entries(u.descriptions ?? {});
  const chosen = picked ?? new Set(descriptions.map(([k]) => k));
  const shown = showAll ? descriptions : descriptions.slice(0, SHOWN_DESCRIPTIONS);
  const changes = u.changes;
  const counts = changes?.counts ?? {};

  return (
    <Card className="page-section-card">
      <CardContent className="flex flex-col gap-3">
        {header}
        {u.found ? <p className="m-0 text-sm text-muted-foreground">{t('found', { tables: u.found.tables, columns: u.found.columns })}</p> : null}

        {changes ? (
          <Section icon={<History />} title={t('changes_title')}
            action={canEdit ? <Button size="sm" variant="ghost" onClick={() => accept.mutate({ changes_seen: true })}>{t('changes_seen')}</Button> : null}>
            <ul className="m-0 list-none p-0">
              {(counts.tables_added || counts.tables_removed) ? <li>{t('changes_tables', { added: counts.tables_added ?? 0, removed: counts.tables_removed ?? 0 })}</li> : null}
              {(counts.columns_added || counts.columns_removed) ? <li>{t('changes_columns', { added: counts.columns_added ?? 0, removed: counts.columns_removed ?? 0 })}</li> : null}
              {changes.columns_removed.length ? <li className="truncate">{changes.columns_removed.slice(0, 6).join(', ')}</li> : null}
              {changes.metrics_affected.length ? <li className="text-foreground">{t('changes_metrics', { names: changes.metrics_affected.join(', ') })}</li> : null}
            </ul>
          </Section>
        ) : null}

        {u.joins.length ? (
          <Section icon={<GitBranch />} title={t('joins_title')}>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {u.joins.map((j) => (
                <li key={j.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="text-foreground">{j.from}</span> → <span className="text-foreground">{j.to}</span>
                    {typeof j.match_rate === 'number' ? <span> · {t('join_match', { rate: Math.round(j.match_rate * 100) })}</span> : null}
                    {j.kept_off && !j.active ? <span className="block text-xs">{t('join_kept_off')}</span> : null}
                  </span>
                  <Switch
                    checked={j.active}
                    disabled={!canEdit || toggleJoin.isPending}
                    onCheckedChange={(on) => toggleJoin.mutate({ id: j.id, on })}
                    aria-label={t('join_use', { from: j.from, to: j.to })}
                  />
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        {u.model && (u.model.metrics || u.model.dimensions) ? (
          <Section icon={<Waypoints />} title={t('model_title')}
            action={onOpenMetrics ? <Button size="sm" variant="outline" onClick={onOpenMetrics}>{t('model_open')}</Button> : null}>
            {t('model_body', { metrics: u.model.metrics, dimensions: u.model.dimensions })}
          </Section>
        ) : null}

        {(u.personal_count ?? 0) > 0 ? (
          <Section icon={<ShieldCheck />} title={t('personal_title')}>
            {t('personal_body', { count: u.personal_count ?? 0 })}{' '}
            <span className="text-foreground">{u.personal.slice(0, 8).join(', ')}</span>
          </Section>
        ) : null}

        {u.inherited ? (
          <Section icon={<History />} title={t('inherited_title')}>
            {t('inherited_body', { count: u.inherited.columns, name: u.inherited.from ?? '' })}
          </Section>
        ) : null}

        {descriptions.length ? (
          <Section icon={<Table2 />} title={t('descriptions_title', { count: descriptions.length })}
            action={canEdit ? (
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" disabled={accept.isPending} onClick={() => accept.mutate({ dismiss_descriptions: true })}>{t('dismiss')}</Button>
                <Button size="sm" disabled={accept.isPending || chosen.size === 0}
                  onClick={() => accept.mutate(chosen.size === descriptions.length ? { descriptions: ['*'] } : { descriptions: [...chosen] })}>
                  {chosen.size === descriptions.length ? t('accept_all') : t('accept_some', { count: chosen.size })}
                </Button>
              </span>
            ) : null}>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {shown.map(([key, text]) => (
                <li key={key} className="flex items-start gap-2">
                  {canEdit ? (
                    <Checkbox className="mt-0.5" checked={chosen.has(key)} aria-label={key}
                      onCheckedChange={(on) => setPicked(() => {
                        const next = new Set(chosen);
                        if (on === true) next.add(key); else next.delete(key);
                        return next;
                      })} />
                  ) : null}
                  <span><span className="text-foreground">{key}</span>: {text}</span>
                </li>
              ))}
            </ul>
            {descriptions.length > SHOWN_DESCRIPTIONS ? (
              <Button size="sm" variant="link" className="px-0" onClick={() => setShowAll((v) => !v)}>
                {showAll ? t('show_fewer') : t('show_all', { count: descriptions.length })}
              </Button>
            ) : null}
          </Section>
        ) : null}

        {u.checks.length ? (
          <Section icon={<ListChecks />} title={t('checks_title')}
            action={canEdit ? <Button size="sm" variant="ghost" onClick={() => accept.mutate({ dismiss_checks: true })}>{t('dismiss')}</Button> : null}>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {u.checks.map((c, i) => (
                <li key={`${c.table}:${c.check}:${c.column ?? ''}`} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1"><span className="text-foreground">{c.table}</span> · {checkWords(t, c)}</span>
                  {canEdit ? (
                    <Button size="sm" variant="outline" disabled={addCheck.isPending} onClick={() => addCheck.mutate({ check: c, index: i })}>
                      {t('check_add')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => router.push(`/chat?data_source_id=${encodeURIComponent(dataSourceId)}`)}>
            <MessageSquare /> {t('ask')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function checkWords(t: ReturnType<typeof useTranslations>, c: SuggestedCheck): string {
  const column = c.column ?? '';
  const p = c.params ?? {};
  switch (c.check) {
    case 'row_count':
      return t('check_row_count', { min: Number(p.min ?? 0) });
    case 'not_null':
      return t('check_not_null', { column });
    case 'unique':
      return t('check_unique', { column });
    case 'accepted_values':
      return t('check_accepted_values', { column, count: Array.isArray(p.values) ? p.values.length : 0 });
    case 'freshness':
      return t('check_freshness', { hours: Number(p.hours ?? 24) });
    default:
      return column || c.check;
  }
}

export default DataUnderstandingCard;
