'use client';

/**
 * Model library, inside the Local models dialog (its models run only on the organization's own Ollama): vetted open
 * models with their licence, memory needed and what they are for. Installing asks the admin to accept the licence
 * (recorded), in the row itself, and shows progress. Enterprise (GET /ai/model-library); says so when it isn't there.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { Progress } from '@/components/aicser-ui/progress';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';

export interface LibraryModel {
  id: string;
  family: string;
  roles: string[];
  licence: string;
  verdict: 'ok' | 'review' | 'avoid';
  params_b?: number | null;
  active_b?: number | null;
  min_ram_gb?: number | null;
  khmer?: string;
  notes?: string;
  installed: boolean;
  blocked: string | null;
  pulling?: { status: string; completed?: number; total?: number; error?: string } | null;
}

interface Library {
  can_manage: boolean;
  ollama_configured: boolean;
  ollama_reachable: boolean | null;
  models: LibraryModel[];
}

/** Share of the download done, 0–100, or null while Ollama hasn't said how big it is. */
export function pullPercent(p: LibraryModel['pulling']): number | null {
  if (!p?.total) return null;
  return Math.min(100, Math.round(((p.completed ?? 0) / p.total) * 100));
}

/** Models matching every word typed (name, family, what they are for, licence); installed ones first. */
export function filterModels(models: LibraryModel[], query: string): LibraryModel[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return models
    .filter((m) => words.every((w) => `${m.id} ${m.family} ${m.roles.join(' ')} ${m.licence}`.toLowerCase().includes(w)))
    .sort((a, b) => Number(b.installed) - Number(a.installed));
}

export function ModelLibrary({ onInstalled }: { onInstalled?: (id: string) => void }) {
  const t = useTranslations('settings');
  const [data, setData] = useState<Library | null>(null);
  const [missing, setMissing] = useState(false);
  const [confirm, setConfirm] = useState<LibraryModel | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [query, setQuery] = useState('');
  const pending = useRef(new Set<string>());

  const load = useCallback(async () => {
    try {
      setData(await fetchApi<Library>('ai/model-library'));
    } catch {
      setMissing(true); // Community edition, or not available here
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const busy = data?.models.some((m) => m.pulling && !['installed', 'failed'].includes(m.pulling.status));
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [busy, load]);

  // A model this person installed here just finished: offer it at once.
  useEffect(() => {
    for (const m of data?.models ?? []) {
      if (m.installed && pending.current.delete(m.id)) onInstalled?.(m.id);
    }
  }, [data, onInstalled]);

  const shown = useMemo(() => filterModels(data?.models ?? [], query), [data, query]);

  if (missing) return <Empty description={t('library_unavailable')} />;
  if (!data) return <div className="flex justify-center p-6"><Spinner /></div>;
  const canInstall = data.can_manage && data.ollama_configured && data.ollama_reachable !== false;

  const install = async () => {
    if (!confirm) return;
    try {
      await fetchApi(`ai/model-library/${encodeURIComponent(confirm.id)}/install`, {
        method: 'POST',
        body: JSON.stringify({ accept_licence: accepted }),
      });
      pending.current.add(confirm.id);
      setConfirm(null);
      void load();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('library_install_failed'));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {!data.ollama_configured ? (
        <Alert title={t('library_connect_ollama')} />
      ) : data.ollama_reachable === false ? (
        <Alert variant="destructive" title={t('library_unreachable')} />
      ) : null}
      <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('library_search')} aria-label={t('library_search')} />
      <ul className="m-0 flex max-h-[46vh] list-none flex-col divide-y overflow-y-auto rounded-lg border p-0">
        {shown.map((m) => {
          const pct = pullPercent(m.pulling);
          const pulling = m.pulling && !['installed', 'failed'].includes(m.pulling.status);
          const asking = confirm?.id === m.id;
          return (
            <li key={m.id} className="flex flex-col gap-2 px-3 py-2.5">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium" title={m.id}>{m.id}</div>
                  <p className="m-0 text-xs text-muted-foreground">
                    {[
                      m.min_ram_gb ? t('library_ram', { gb: m.min_ram_gb }) : null,
                      m.params_b ? t('library_params', { b: m.params_b }) : null,
                      m.roles.join(', '),
                      m.licence,
                    ].filter(Boolean).join(' · ')}
                  </p>
                  {m.blocked && !m.installed ? <p className="m-0 text-xs text-muted-foreground">{m.blocked}</p> : null}
                  {m.pulling?.status === 'failed' ? <p className="m-0 text-xs text-destructive">{m.pulling.error}</p> : null}
                </div>
                {m.verdict === 'review' && !m.installed ? <Badge variant="outline" className="shrink-0">{t('library_custom_licence')}</Badge> : null}
                {m.installed ? (
                  <Badge className="shrink-0 border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">{t('library_installed')}</Badge>
                ) : pulling ? (
                  <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <Spinner className="size-3.5" />
                    {pct !== null ? `${pct}%` : m.pulling?.status}
                  </span>
                ) : !m.blocked && canInstall && !asking ? (
                  <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={() => { setAccepted(false); setConfirm(m); }}>
                    {t('library_install')}
                  </Button>
                ) : null}
              </div>
              {pulling ? <Progress className="h-1.5" value={pct ?? 5} aria-label={m.pulling?.status} /> : null}
              {asking ? (
                <div className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5">
                  <p className="m-0 text-xs text-muted-foreground">{t('library_install_body', { licence: m.licence, gb: m.min_ram_gb ?? '?' })}</p>
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} />
                    {t('library_accept', { licence: m.licence })}
                  </label>
                  <div className="flex justify-end gap-2">
                    <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(null)}>{t('cancel')}</Button>
                    <Button type="button" size="sm" disabled={!accepted} onClick={() => void install()}>{t('library_install')}</Button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
        {shown.length === 0 ? <li className="px-3 py-4 text-sm text-muted-foreground">{t('library_none_match')}</li> : null}
      </ul>
    </div>
  );
}
