'use client';

/**
 * AI data residency: which AI providers and hosts may process this organization's prompts
 * and data. Enforced server-side on every AI call; blocked models are skipped in favour of
 * allowed ones.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { Table, TableBody, TableCell, TableRow } from '@/components/aicser-ui/table';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { useHasFeature } from '@/components/app-shell/useNavItems';
import type { TabComponentProps } from '../page';

interface Policy {
  allowed_providers: string[];
  allowed_hosts: string[];
  decision_layer: boolean;
  deployment_default?: Record<string, unknown> | null;
  configured?: ConfiguredEndpoint[];
  map?: DataMap;
}

/** Where the organization's data is kept and processed (server: residency_router._data_map). */
interface DataMap {
  files?: { backend?: string; host?: string | null; bucket?: string | null; region?: string | null };
  apps?: Record<string, number>;
  ocr?: { mode?: string; on_server?: boolean; own_server?: string | null; own_server_allowed?: boolean | null;
    vision_model?: string; vision_allowed?: boolean | null; languages?: string | null };
  search?: { embeddings?: string; on_server?: boolean };
  sharing?: { outside_sharing?: boolean };
  email_in?: boolean;
  mailboxes?: number;
  leaves?: string[];
  location?: { hosted_in?: string | null; country?: string | null; matches?: boolean | null;
    rule?: { rule?: string; local?: boolean; verify?: boolean } | null };
}

interface ConfiguredEndpoint {
  provider: string;
  host: string;
  example: string;
  allowed: boolean;
  /** Runs on a key the organization or this admin added. */
  own_key?: boolean;
}

const PROVIDERS = ['azure', 'openai', 'anthropic', 'google', 'openrouter', 'groq', 'ollama'];
const PROVIDER_LABELS: Record<string, string> = {
  azure: 'Azure OpenAI',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google (Gemini)',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  ollama: 'Ollama (self-hosted)',
};

type Draft = { providers: string[]; hosts: string[]; decisionLayer: boolean };

/** Free-text hosts, added the same way as the old tag field: Enter, comma, or space. */
function HostTags({ value, onChange, placeholder, disabled }: {
  value: string[]; onChange: (next: string[]) => void; placeholder: string; disabled?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const parts = raw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) {
      setDraft('');
      return;
    }
    const next = [...value];
    for (const part of parts) if (!next.includes(part)) next.push(part);
    onChange(next);
    setDraft('');
  };
  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {value.map((host) => (
            <Badge key={host} variant="secondary" className="gap-1">
              {host}
              <button
                type="button"
                disabled={disabled}
                className="inline-flex border-0 bg-transparent p-0 text-current disabled:opacity-50"
                aria-label={host}
                onClick={() => onChange(value.filter((item) => item !== host))}
              >
                <X className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      ) : null}
      <Input
        value={draft}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => {
          const next = e.target.value;
          if (/[,\s]/.test(next)) add(next);
          else setDraft(next);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(draft);
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
      />
    </div>
  );
}

export default function AIResidencyTab(_: TabComponentProps) {
  const t = useTranslations('settings.residency');
  const message = notify;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [providers, setProviders] = useState<string[]>([]);
  const [hosts, setHosts] = useState<string[]>([]);
  const [decisionLayer, setDecisionLayer] = useState(true);
  const [deploymentDefault, setDeploymentDefault] = useState<Record<string, unknown> | null>(null);
  const [configured, setConfigured] = useState<ConfiguredEndpoint[]>([]);
  const [blocksAll, setBlocksAll] = useState(false);
  const [dataMap, setDataMap] = useState<DataMap | null>(null);
  const hasFeature = useHasFeature();
  const canEnforce = hasFeature('ai_residency');
  const previewTimer = useRef<number | null>(null);
  const draft = useRef<Draft>({ providers: [], hosts: [], decisionLayer: true });

  // Live preview: the same server check every AI call uses, run on the policy being edited,
  // so the effect is visible before saving (not only as an error on Save).
  const preview = useCallback(() => {
    if (previewTimer.current) window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(async () => {
      try {
        const v = draft.current;
        const res = await fetchApi<{ configured: ConfiguredEndpoint[]; blocks_all: boolean }>('api/ai-residency/preview', {
          method: 'POST',
          body: JSON.stringify({
            allowed_providers: v.providers || [],
            allowed_hosts: v.hosts || [],
            decision_layer: v.decisionLayer !== false,
          }),
          headers: { 'Content-Type': 'application/json' },
        });
        setConfigured(res.configured || []);
        setBlocksAll(Boolean(res.blocks_all));
      } catch {
        /* preview is advisory; Save still validates */
      }
    }, 350);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = await fetchApi<Policy>('api/ai-residency');
      const next = {
        providers: p.allowed_providers || [],
        hosts: p.allowed_hosts || [],
        decisionLayer: p.decision_layer !== false,
      };
      draft.current = next;
      setProviders(next.providers);
      setHosts(next.hosts);
      setDecisionLayer(next.decisionLayer);
      setDeploymentDefault(p.deployment_default || null);
      setConfigured(p.configured || []);
      setDataMap(p.map ?? null);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => () => {
    if (previewTimer.current) window.clearTimeout(previewTimer.current);
  }, []);

  const save = async () => {
    const v = draft.current;
    setSaving(true);
    try {
      const res = await fetchApi<{ configured?: ConfiguredEndpoint[] }>('api/ai-residency', {
        method: 'PUT',
        body: JSON.stringify({
          allowed_providers: v.providers,
          allowed_hosts: v.hosts,
          decision_layer: v.decisionLayer,
        }),
        headers: { 'Content-Type': 'application/json' },
      });
      setConfigured(res?.configured || []);
      message.success(t('saved'));
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const changeProviders = (next: string[]) => {
    draft.current = { ...draft.current, providers: next };
    setProviders(next);
    preview();
  };

  return (
    <AicserUi>
      <Card>
        <CardContent className="flex flex-col gap-4">
          {loading ? (
            <div className="flex flex-col gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : (
            <>
              <p className="m-0 text-sm text-muted-foreground">{t('desc')}</p>
              {dataMap ? <DataMapView map={dataMap} /> : null}
              {!canEnforce ? (
                <Alert
                  variant="info"
                  title={t('enforce_needs_plan')}
                  action={<Button size="sm" variant="outline" onClick={() => window.dispatchEvent(new CustomEvent('open-pricing-modal'))}>{t('see_plans')}</Button>}
                />
              ) : null}
              {deploymentDefault ? <Alert variant="info" title={t('deployment_default')} /> : null}
              <div className="flex max-w-xl flex-col gap-5">
                <Field>
                  <FieldLabel>{t('providers')}</FieldLabel>
                  <div className="flex flex-col gap-2">
                    {providers.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{t('any')}</p> : null}
                    {PROVIDERS.map((p) => (
                      <label key={p} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={providers.includes(p)}
                          disabled={!canEnforce}
                          onCheckedChange={(checked) => changeProviders(checked === true ? Array.from(new Set([...providers, p])) : providers.filter((item) => item !== p))}
                        />
                        {PROVIDER_LABELS[p] || p}
                      </label>
                    ))}
                  </div>
                  <FieldDescription>{t('providers_help')}</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel>{t('hosts')}</FieldLabel>
                  <HostTags
                    value={hosts}
                    disabled={!canEnforce}
                    placeholder={t('hosts_ph')}
                    onChange={(next) => {
                      draft.current = { ...draft.current, hosts: next };
                      setHosts(next);
                      preview();
                    }}
                  />
                  <FieldDescription>{t('hosts_help')}</FieldDescription>
                </Field>
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldLabel htmlFor="residency-decision">{t('decision_layer')}</FieldLabel>
                    <FieldDescription>{t('decision_layer_help')}</FieldDescription>
                  </FieldContent>
                  <Switch
                    id="residency-decision"
                    checked={decisionLayer}
                    disabled={!canEnforce}
                    onCheckedChange={(checked) => {
                      draft.current = { ...draft.current, decisionLayer: checked };
                      setDecisionLayer(checked);
                      preview();
                    }}
                  />
                </Field>
                {configured.length > 0 ? (
                  <Field>
                    <FieldLabel>{t('configured_title')}</FieldLabel>
                    <ul className="m-0 flex list-none flex-col divide-y rounded-lg border border-border p-0">
                      {configured.map((e) => (
                        <li key={`${e.provider}-${e.host}-${e.example}`} className="flex items-center justify-between gap-3 px-3 py-2">
                          <span className="flex min-w-0 flex-col">
                            <span className="break-all">{e.example}</span>
                            <span className="text-xs text-muted-foreground">
                              {PROVIDER_LABELS[e.provider] || e.provider}
                              {e.host ? ` · ${e.host}` : ''}
                              {e.own_key ? ` · ${t('own_key')}` : ''}
                            </span>
                          </span>
                          <Badge
                            variant={e.allowed ? 'secondary' : 'destructive'}
                            className={e.allowed ? 'bg-green-600/15 text-green-700 dark:text-green-400' : undefined}
                          >
                            {e.allowed ? t('allowed') : t('blocked')}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                    <FieldDescription>{t('configured_help')}</FieldDescription>
                  </Field>
                ) : null}
                {blocksAll ? <Alert variant="destructive" title={t('blocks_all')} /> : null}
                <div>
                  <Button disabled={saving || blocksAll || !canEnforce} onClick={() => void save()}>
                    {saving ? <Spinner /> : null}
                    {t('save')}
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </AicserUi>
  );
}

function DataMapView({ map }: { map: DataMap }) {
  const t = useTranslations('settings.residency');
  const yes = (ok: boolean | null | undefined, good: string, bad: string) =>
    ok == null ? null : (
      <Badge
        variant={ok ? 'secondary' : 'warning'}
        className={ok ? 'bg-green-600/15 text-green-700 dark:text-green-400' : undefined}
      >
        {ok ? good : bad}
      </Badge>
    );
  const files = map.files ?? {};
  const ocr = map.ocr ?? {};
  const rows: { key: string; what: string; where: React.ReactNode }[] = [
    { key: 'files', what: t('map_files'), where: <>
      {t(`backend_${files.backend ?? 'unknown'}`)}{files.host ? ` · ${files.host}` : ''}{files.bucket ? ` · ${files.bucket}` : ''}{files.region ? ` · ${files.region}` : ''}
    </> },
    { key: 'apps', what: t('map_apps'), where: Object.keys(map.apps ?? {}).length
      ? Object.entries(map.apps ?? {}).map(([k, n]) => t(k === 'postgres' ? 'apps_own' : 'apps_platform', { count: n })).join(' · ')
      : t('apps_none') },
    { key: 'ocr', what: t('map_ocr'), where: <>
      {[ocr.on_server ? t('ocr_on_server') : null, ocr.own_server ? t('ocr_own', { host: ocr.own_server }) : null,
        ocr.mode !== 'local' ? t('ocr_vision', { model: ocr.vision_model ?? '' }) : null].filter(Boolean).join(' → ')}{' '}
      {ocr.mode === 'local' ? <Badge variant="secondary" className="bg-green-600/15 text-green-700 dark:text-green-400">{t('ocr_local_only')}</Badge> : yes(ocr.vision_allowed, t('allowed'), t('blocked'))}
    </> },
    { key: 'search', what: t('map_search'), where: <>{map.search?.on_server ? t('search_local') : t('search_remote', { provider: map.search?.embeddings ?? '' })}</> },
    { key: 'sharing', what: t('map_sharing'), where: <>{map.sharing?.outside_sharing ? t('sharing_on') : t('sharing_off')}</> },
    { key: 'email', what: t('map_email'), where: <>{map.email_in ? t('email_on') : t('email_off')}</> },
    { key: 'mailboxes', what: t('map_mailboxes'), where: <>{map.mailboxes ? t('mailboxes_on', { n: map.mailboxes }) : t('mailboxes_off')}</> },
    { key: 'trail', what: t('map_trail'), where: <a href="/settings?tab=audit" className="underline">{t('trail_where')}</a> },
    ...(map.location?.rule ? [{ key: 'location', what: t('map_location'), where: <>
      {map.location.hosted_in ? t('location_hosted', { region: map.location.hosted_in }) : t('location_not_declared')}
      {' · '}{map.location.rule.rule}{map.location.rule.verify ? ` ${t('location_verify')}` : ''}
    </> }] : []),
  ];
  const leaves = map.leaves ?? [];
  return (
    <div className="flex flex-col gap-2">
      <h3 className="m-0 text-sm font-medium">{t('map_title')}</h3>
      {map.location?.matches === false ? (
        <Alert variant="warning" title={t('location_mismatch', { region: map.location.hosted_in ?? '', country: map.location.country ?? '' })} />
      ) : null}
      <Alert
        variant={leaves.length ? 'info' : 'success'}
        title={leaves.length ? t('map_leaves', { parts: leaves.map((l) => t(`map_${l}`)).join(', ') }) : t('map_sovereign')}
      />
      <Table>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell className="w-48 whitespace-normal font-medium">{row.what}</TableCell>
              <TableCell className="whitespace-normal">{row.where}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
