'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Info, Package, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { fetchApi } from '@/utils/api';
import { notify } from '@/lib/ui/notify';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

type Approved = { name: string; version: string; license?: string | null; size: number; sha256: string; added_at?: string };
type Policy = { pyodide_version: string; extra: Approved[] };

/** One `name==version` per line (or comma-separated). Mirrors the server `_SPEC` rule. */
/** Mirrors server/ee/modules/notebook_runs/packages.py `_SPEC`. */
const SPEC_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*==[A-Za-z0-9][A-Za-z0-9.+!_-]*$/;

function parseSpecs(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const spec = part.trim();
    if (!spec || seen.has(spec)) continue;
    seen.add(spec);
    out.push(spec);
  }
  return out;
}

/** The Python packages notebooks can use here: Pyodide's own, plus those an admin approves
 * (Enterprise). Shows nothing where the package list isn't available. */
export function PackagesButton() {
  const t = useTranslations('notebooks');
  const message = notify;
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  const specs = useMemo(() => parseSpecs(draft), [draft]);
  const invalid = specs.filter((s) => !SPEC_RE.test(s));
  const canApprove = specs.length > 0 && invalid.length === 0 && !busy;

  const load = useCallback(async () => {
    try {
      setPolicy(await fetchApi<Policy>('/api/notebook-runs/packages'));
    } catch {
      setPolicy(null);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!policy) return null;

  const add = async () => {
    if (!canApprove) return;
    setBusy(true);
    setWarning(null);
    const missing = new Set<string>();
    const errors: string[] = [];
    try {
      for (const spec of specs) {
        try {
          const out = await fetchApi<Approved & { missing_dependencies?: string[] }>('/api/notebook-runs/packages', {
            method: 'POST', body: JSON.stringify({ spec }),
          });
          for (const dep of out.missing_dependencies ?? []) missing.add(dep);
        } catch (err) {
          errors.push(`${spec}: ${err instanceof Error ? err.message : t('packages_failed')}`);
        }
      }
      if (missing.size) setWarning(t('packages_missing_deps', { deps: [...missing].join(', ') }));
      if (errors.length) message.error(errors.join('\n'));
      else setDraft('');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (name: string) => {
    try {
      await fetchApi(`/api/notebook-runs/packages/${encodeURIComponent(name)}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('packages_failed'));
    }
  };

  return (
    <AicserUi>
      <Button variant="outline" onClick={() => setOpen(true)}><Package />{t('packages')}</Button>
      <Dialog open={open} onOpenChange={(next) => { if (!next) setOpen(false); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {t('packages')}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="text-muted-foreground" aria-label={t('packages_help', { version: policy.pyodide_version })}>
                    <Info className="size-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{t('packages_help', { version: policy.pyodide_version })}</TooltipContent>
              </Tooltip>
            </DialogTitle>
          </DialogHeader>
          <div className="mb-3 flex w-full flex-col gap-2">
            <Textarea
              value={draft}
              placeholder={t('packages_placeholder')}
              aria-label={t('packages_add')}
              rows={3}
              className="font-mono text-sm"
              onChange={(e) => setDraft(e.target.value)}
            />
            {invalid.length > 0 ? (
              <p className="m-0 text-xs text-destructive">{t('packages_invalid', { specs: invalid.join(', ') })}</p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <p className="m-0 text-xs text-muted-foreground">
                {specs.length > 0 ? t('packages_count', { count: specs.length }) : t('packages_hint')}
              </p>
              <Button disabled={!canApprove} onClick={() => void add()}>
                {busy ? <Spinner /> : null}
                {t('packages_add')}
              </Button>
            </div>
          </div>
          {warning ? <Alert variant="warning" title={warning} className="mb-3" /> : null}
          {policy.extra.length === 0 ? (
            <p className="m-0 text-sm text-muted-foreground">{t('packages_none')}</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {policy.extra.map((p) => (
                <li key={p.name} className="flex items-center justify-between gap-2 border-b border-border py-2 last:border-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.name}</span>
                    <span className="text-sm text-muted-foreground">{p.version}</span>
                    {p.license ? <Badge variant="secondary">{p.license}</Badge> : null}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="text-xs text-muted-foreground">{Math.max(1, Math.round(p.size / 1024))} KB</span>
                      </TooltipTrigger>
                      <TooltipContent>{`SHA-256 ${p.sha256}`}</TooltipContent>
                    </Tooltip>
                  </div>
                  <Button variant="ghost" size="icon-sm" aria-label={t('packages_remove')} onClick={() => void remove(p.name)}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </AicserUi>
  );
}
