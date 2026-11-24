'use client';

/**
 * Model Library: vetted open models an organization's admins install into their own Ollama, with the
 * licence, download size, memory needed and Khmer support for each. Installing asks the admin to accept the
 * licence (recorded) and shows progress; the model is then offered in the model picker. Enterprise
 * (GET /ai/model-library); hidden when the route isn't there.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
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

export function ModelLibrary() {
  const t = useTranslations('settings');
  const [data, setData] = useState<Library | null>(null);
  const [missing, setMissing] = useState(false);
  const [confirm, setConfirm] = useState<LibraryModel | null>(null);
  const [accepted, setAccepted] = useState(false);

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

  if (missing || !data) return null;

  const install = async () => {
    if (!confirm) return;
    try {
      await fetchApi(`ai/model-library/${encodeURIComponent(confirm.id)}/install`, {
        method: 'POST',
        body: JSON.stringify({ accept_licence: accepted }),
      });
      setConfirm(null);
      void load();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('library_install_failed'));
    }
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="model-library-title">
      <div>
        <h3 id="model-library-title" className="m-0 text-base font-semibold">{t('library_title')}</h3>
        <p className="m-0 text-sm text-muted-foreground">{t('library_subtitle')}</p>
      </div>
      {!data.ollama_configured ? (
        <Alert title={t('library_connect_ollama')} />
      ) : data.ollama_reachable === false ? (
        <Alert variant="destructive" title={t('library_unreachable')} />
      ) : null}
      <ul className="m-0 flex list-none flex-col divide-y rounded-lg border p-0">
        {data.models.map((m) => {
          const pct = pullPercent(m.pulling);
          const pulling = m.pulling && !['installed', 'failed'].includes(m.pulling.status);
          return (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {m.id}
                  <Badge variant="outline">{m.licence}</Badge>
                  {m.verdict === 'review' ? <Badge variant="outline">{t('library_custom_licence')}</Badge> : null}
                </div>
                <p className="m-0 text-xs text-muted-foreground">
                  {[
                    m.params_b ? t('library_params', { b: m.params_b }) : null,
                    m.min_ram_gb ? t('library_ram', { gb: m.min_ram_gb }) : null,
                    m.roles.join(', '),
                  ].filter(Boolean).join(' · ')}
                </p>
                {m.pulling?.status === 'failed' ? (
                  <p className="m-0 text-xs text-destructive">{m.pulling.error}</p>
                ) : null}
                {pulling ? <Progress className="mt-1.5 h-1.5" value={pct ?? 5} aria-label={m.pulling?.status} /> : null}
              </div>
              {m.installed ? (
                <Badge className="border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  {t('library_installed')}
                </Badge>
              ) : pulling ? (
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Spinner className="size-3.5" />
                  {pct !== null ? `${pct}%` : m.pulling?.status}
                </span>
              ) : m.blocked ? (
                <span className="max-w-60 text-xs text-muted-foreground">{m.blocked}</span>
              ) : data.can_manage && data.ollama_configured ? (
                <Button size="sm" variant="outline" onClick={() => { setAccepted(false); setConfirm(m); }}>
                  {t('library_install')}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Dialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('library_install_title', { model: confirm?.id ?? '' })}</DialogTitle>
          </DialogHeader>
          <p className="m-0 text-sm text-muted-foreground">
            {t('library_install_body', { licence: confirm?.licence ?? '', gb: confirm?.min_ram_gb ?? '?' })}
          </p>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} />
            {t('library_accept', { licence: confirm?.licence ?? '' })}
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>{t('cancel')}</Button>
            <Button disabled={!accepted} onClick={() => void install()}>{t('library_install')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
