'use client';

/**
 * Models on the organization's own machines, in three steps that need no typing when things are where they usually
 * are: the model servers found on this machine (Ollama, LM Studio, llama.cpp, MLX, vLLM, SGLang), which of their models Aicser may
 * use, and, for Ollama, finding and downloading another one. How a model runs is under one fold, with the server's own
 * defaults. On hosted Aicser, which can't reach people's computers, it says where those models do work.
 */
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Check, Download, ExternalLink, Eye, Monitor, RefreshCw, Search, Server, Trash2, Wrench, X } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Field, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Progress } from '@/components/aicser-ui/progress';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { dialog } from '@/lib/ui/dialog';
import { fetchApi } from '@/utils/api';
import {
  ModelCheckLine,
  ModelConnectionFields,
  emptyConnection,
  headersObject,
  type ConnectionValue,
  type ModelProfile,
} from '@/components/settings/ModelConnectionFields';
import { UiText } from '@/lib/i18n/uiText';

export interface LocalServer {
  kind: 'ollama' | 'lmstudio' | 'llamacpp' | 'mlx' | 'vllm' | 'sglang' | 'openai';
  name: string;
  endpoint: string;
  models: { id: string; size: number | null }[];
}
export interface LocalOptions {
  context?: number;
  gpu_layers?: number;
  keep_alive_minutes?: number;
  max_tokens?: number;
}
export interface LocalSetup {
  endpoint: string;
  kind: LocalServer['kind'];
  api_key: string;
  models: string[];
  model: string;
  options: LocalOptions;
  /** A server on a company network: extra headers, the company's certificate authority ("" removes the saved one,
   * null keeps it) and a proxy. */
  headers?: Record<string, string>;
  ca_cert?: string | null;
  proxy?: string;
}
/** What the server sends back about a saved local server: never the secrets themselves. */
type SavedLocal = Partial<Omit<LocalSetup, 'headers'>> & {
  headers?: Record<string, string>;
  has_ca_cert?: boolean;
  profiles?: Record<string, ModelProfile>;
};
interface Found {
  repo: string;
  name: string;
  author: string;
  downloads: number;
  licence: string | null;
  abilities: string[];
}
interface FileOption {
  quant: string;
  size: number;
}
interface Pull {
  name: string;
  status: string;
  completed?: number;
  total?: number;
  error?: string;
}

export const gigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(bytes < 1e10 ? 1 : 0)} GB`;
export const pullName = (repo: string, quant: string): string => `hf.co/${repo}:${quant}`;
const DONE = ['installed', 'failed', 'cancelled'];
const DESKTOP = process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL || 'https://aicser.com';
const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

/** One model being downloaded into Ollama: its progress, and stopping it. */
function Downloading({ endpoint, name, onEnd }: { endpoint: string; name: string; onEnd: (ok: boolean) => void }) {
  const t = useTranslations('local_models');
  const [pull, setPull] = useState<Pull>({ name, status: 'starting' });
  useEffect(() => {
    let on = true;
    const timer = window.setInterval(() => {
      fetchApi<{ progress: Pull | null }>(`local-models/pull?endpoint=${encodeURIComponent(endpoint)}&name=${encodeURIComponent(name)}`)
        .then(({ progress }) => {
          if (!on || !progress) return;
          setPull(progress);
          if (DONE.includes(progress.status)) {
            window.clearInterval(timer);
            onEnd(progress.status === 'installed');
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      on = false;
      window.clearInterval(timer);
    };
  }, [endpoint, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const pct = pull.total ? Math.min(100, Math.round(((pull.completed ?? 0) / pull.total) * 100)) : null;
  const failed = pull.status === 'failed';
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border p-3 text-sm" role="status">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
        {pull.total && !failed ? <span className="text-xs tabular-nums text-muted-foreground">{gigabytes(pull.completed ?? 0)} / {gigabytes(pull.total)}</span> : null}
        {DONE.includes(pull.status) ? null : (
          <Button type="button" size="icon-sm" variant="ghost" aria-label={t('cancel')} onClick={() => void fetchApi('local-models/pull/cancel', json({ endpoint, name }))}><X /></Button>
        )}
      </div>
      {failed ? <span className="text-xs text-destructive">{pull.error}</span> : <Progress className="h-1.5" value={pct ?? 3} aria-label={name} />}
    </div>
  );
}

/** Models this installation already serves (its own model server, AicserAI runtime: e.g. Aicser's own model). They are
 * in the chat model menu already; nothing to connect here. */
function RunningHere() {
  const t = useTranslations('local_models');
  const [models, setModels] = useState<{ id: string; name?: string; description?: string }[]>([]);
  useEffect(() => {
    let on = true;
    fetchApi<{ models?: { id: string; name?: string; description?: string }[] }>('ai/models')
      .then((r) => on && setModels((r?.models ?? []).filter((m) => String(m.id).startsWith('runtime_'))))
      .catch(() => undefined);
    return () => { on = false; };
  }, []);
  if (!models.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={t('running_here')}>
      <span className="text-sm font-medium">{t('running_here')}</span>
      <ul className="m-0 flex list-none flex-col divide-y rounded-lg border p-0">
        {models.map((m) => (
          <li key={m.id} className="flex items-center gap-3 px-3 py-2">
            <Server className="size-4 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{m.name ?? m.id}</span>
              <span className="block truncate text-xs text-muted-foreground">{t('running_here_hint')}</span>
            </span>
            <Badge variant="secondary">{t('ready')}</Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Find a model on Hugging Face and pick its size; what is downloaded is named exactly. */
/** Measured by Aicser on ordinary computers, licensed for any use (Apache-2.0). */
const SUGGESTED = [
  { name: 'qwen3.5:4b', label: 'Qwen 3.5 4B', why: 'for_data', size: 2.74e9 },
  { name: 'gemma4:e4b', label: 'Gemma 4 E4B', why: 'for_languages', size: 5.15e9 },
] as const;

interface Vetted {
  id: string;
  family: string;
  licence: string;
  verdict: 'ok' | 'review' | 'avoid';
  roles: string[];
  min_ram_gb: number | null;
  params_b: number | null;
  context_k: number | null;
  fits: boolean | null;
  pull_ref: string | null;
  gguf_file: string | null;
  measured: { score?: number; khmer?: number } | null;
}
type VettedList = { models: Vetted[]; machine: { ram_gb?: number | null }; restricted: boolean; can_download_file: boolean };

/** The one vetted list (shared with Aicser Desktop and the Model Library): what fits this server first, then what
 * we measured best. Download into Ollama, or the file itself into the folder this server's llama.cpp serves. */
function VettedModels({ onOllama, busy, installed, toFolder, fallback = null }: {
  onOllama?: (name: string) => void; busy: boolean; installed: string[]; toFolder?: boolean; fallback?: ReactNode;
}) {
  const t = useTranslations('local_models');
  const [list, setList] = useState<VettedList | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<Record<string, string>>({});
  useEffect(() => {
    let on = true;
    fetchApi<VettedList>('local-models/catalog?licence=all')
      .then((r) => on && (Array.isArray(r?.models) ? setList(r) : setFailed(true)))
      .catch(() => on && setFailed(true));
    return () => {
      on = false;
    };
  }, []);
  if (failed) return <>{fallback}</>; // Community: the measured suggestions
  if (!list) return <Skeleton className="h-24" />;
  const fileDownload = async (m: Vetted) => {
    try {
      await fetchApi('local-models/download', json({ model_id: m.id, licence_read: m.verdict === 'review' }));
      setSaving((s) => ({ ...s, [m.id]: t('file_downloading') }));
      const poll = window.setInterval(async () => {
        const p = (await fetchApi<{ progress: { status: string; completed: number; total: number; error?: string } | null }>(
          `local-models/download?model_id=${encodeURIComponent(m.id)}`)).progress;
        if (!p) return;
        const pct = p.total ? Math.round((p.completed / p.total) * 100) : 0;
        setSaving((s) => ({ ...s, [m.id]: p.status === 'done' ? t('file_done') : p.status === 'failed' ? (p.error ?? t('search_failed')) : `${pct}%` }));
        if (p.status !== 'downloading') window.clearInterval(poll);
      }, 2000);
    } catch (e) {
      setSaving((s) => ({ ...s, [m.id]: e instanceof Error ? e.message : t('search_failed') }));
    }
  };
  const shown = list.models.filter((m) => m.gguf_file && !(m.pull_ref && installed.includes(m.pull_ref))).slice(0, 12);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="flex-1">
          {list.machine.ram_gb ? t('vetted_for_machine', { gb: list.machine.ram_gb }) : t('vetted')}
          {list.restricted ? ` · ${t('vetted_restricted')}` : ''}
        </span>
      </div>
      <ul className="m-0 flex max-h-80 list-none flex-col divide-y overflow-y-auto rounded-lg border p-0">
        {shown.map((m) => {
          const note = [
            m.params_b ? t('parameters', { n: m.params_b }) : null,
            m.context_k ? t('reads', { n: m.context_k * 1000 }) : null,
            m.licence,
          ].filter(Boolean).join(' · ');
          return (
            <li key={m.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 truncate text-sm font-medium">
                  {m.id}
                  {m.measured?.score != null ? <Badge variant="secondary">{t('score', { n: m.measured.score })}</Badge> : null}
                  {m.measured?.khmer != null ? <Badge variant="outline">{t('khmer_score', { n: m.measured.khmer })}</Badge> : null}
                  {m.fits === false ? <Badge variant="warning">{t('needs_gb', { gb: m.min_ram_gb ?? 0 })}</Badge> : null}
                </span>
                <span className="block truncate text-xs text-muted-foreground" title={note}>{note}</span>
              </span>
              {saving[m.id] ? <span className="text-xs text-muted-foreground">{saving[m.id]}</span> : null}
              {onOllama && m.pull_ref ? (
                <Button type="button" size="sm" variant="outline" disabled={busy || m.verdict === 'avoid'} onClick={() => onOllama(m.pull_ref as string)}><Download />{t('download')}</Button>
              ) : null}
              {toFolder && list.can_download_file && !onOllama ? (
                <Button type="button" size="sm" variant="outline" disabled={Boolean(saving[m.id]) || m.verdict === 'avoid'}
                  onClick={() => (m.verdict === 'review'
                    ? dialog.confirm({ title: m.id, content: t('read_licence', { licence: m.licence }), onOk: () => fileDownload(m) })
                    : void fileDownload(m))}><Download />{t('download_file')}</Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FindModel({ onDownload, busy, installed }: { onDownload: (name: string) => void; busy: boolean; installed: string[] }) {
  const t = useTranslations('local_models');
  const format = useFormatter();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [open, setOpen] = useState<Found | null>(null);
  const [files, setFiles] = useState<{ options: FileOption[]; parameters: number | null; context: number | null; abilities: string[]; licence: string | null } | null>(null);
  const [quant, setQuant] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);

  useEffect(() => {
    // A link to a model is that model.
    const link = /^(?:https?:\/\/)?(?:huggingface\.co|hf\.co)\/([\w.-]+)\/([\w.-]+)/.exec(query.trim());
    const q = link ? `${link[1]}/${link[2]}` : query.trim();
    if (q.length < 2) return setFound(null);
    let on = true;
    const timer = window.setTimeout(() => {
      setLooking(true);
      fetchApi<{ models: Found[] }>(`local-models/search?q=${encodeURIComponent(q)}`)
        .then((r) => on && (setFound(r.models), setProblem(null)))
        .catch((e: unknown) => on && setProblem(e instanceof Error ? e.message : t('search_failed')))
        .finally(() => on && setLooking(false));
    }, 400);
    return () => {
      on = false;
      window.clearTimeout(timer);
    };
  }, [query, t]);

  useEffect(() => {
    if (!open) return;
    let on = true;
    setFiles(null);
    fetchApi<NonNullable<typeof files>>(`local-models/search/files?repo=${encodeURIComponent(open.repo)}`)
      .then((r) => {
        if (!on) return;
        setFiles(r);
        setQuant(r.options[0]?.quant ?? '');
      })
      .catch((e: unknown) => on && setProblem(e instanceof Error ? e.message : t('search_failed')));
    return () => {
      on = false;
    };
  }, [open, t]);

  const typed = query.trim();
  const tag = /^[A-Za-z0-9][\w./-]*:[\w.-]+$/.test(typed) ? typed : null; // an exact Ollama name, like qwen3:4b
  const size = files?.options.find((o) => o.quant === quant)?.size;
  const details = files && open ? [
    files.parameters ? t('parameters', { n: format.number(files.parameters / 1e9, { maximumFractionDigits: 1 }) }) : null,
    files.context ? t('reads', { n: format.number(files.context) }) : null,
    files.licence,
  ].filter(Boolean).join(' · ') : '';

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input className="pl-8" value={query} onChange={(e) => { setQuery(e.target.value); setOpen(null); }} placeholder={t('find')} aria-label={t('find')} />
        {looking ? <Spinner className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2" /> : null}
      </div>
      {tag ? (
        <Button type="button" variant="outline" className="justify-start" disabled={busy} onClick={() => onDownload(tag)}><Download />{t('download_named', { name: tag })}</Button>
      ) : null}
      {problem ? <p className="m-0 text-sm text-destructive">{problem}</p> : null}
      {!query.trim() && !open ? (
        <VettedModels onOllama={onDownload} busy={busy} installed={installed} fallback={
          <ul className="m-0 flex list-none flex-col divide-y rounded-lg border p-0">
            {SUGGESTED.filter((m) => !installed.includes(m.name)).map((m) => (
              <li key={m.name} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{m.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{t(m.why)}</span>
                </span>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onDownload(m.name)}><Download />{gigabytes(m.size)}</Button>
              </li>
            ))}
          </ul>
        } />
      ) : null}
      {found && !open ? (
        <ul className="m-0 flex max-h-72 list-none flex-col divide-y overflow-y-auto rounded-lg border p-0">
          {found.map((m) => (
            <li key={m.repo}>
              <button type="button" className="flex w-full items-center gap-3 border-0 bg-transparent px-3 py-2 text-left hover:bg-muted" onClick={() => setOpen(m)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{m.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[m.author, m.licence].filter(Boolean).join(' · ')}</span>
                </span>
                {m.abilities.includes('vision') ? <Eye className="size-4 text-muted-foreground" aria-label={t('vision')} /> : null}
                {m.abilities.includes('tools') ? <Wrench className="size-4 text-muted-foreground" aria-label={t('tools')} /> : null}
                <span className="w-14 text-right text-xs tabular-nums text-muted-foreground">{format.number(m.downloads, { notation: 'compact' })}</span>
              </button>
            </li>
          ))}
          {found.length === 0 ? <li className="px-3 py-3 text-sm text-muted-foreground">{t('none_found')}</li> : null}
        </ul>
      ) : null}
      {open ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{open.name}</div>
              <div className="text-xs text-muted-foreground">{files ? details : open.author}</div>
            </div>
            <Button asChild variant="ghost" size="icon-sm" aria-label={t('card')}><a href={`https://huggingface.co/${open.repo}`} target="_blank" rel="noreferrer"><ExternalLink /></a></Button>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t('back')} onClick={() => setOpen(null)}><X /></Button>
          </div>
          {!files ? <Skeleton className="h-9" /> : files.options.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{t('no_files')}</p> : (
            <>
              {files.abilities.length ? <div className="flex flex-wrap gap-1.5">{files.abilities.map((a) => <Badge key={a} variant="outline">{t(a as never)}</Badge>)}</div> : null}
              <div className="flex gap-2">
                <NativeSelect className="flex-1" value={quant} onChange={(e) => setQuant(e.target.value)} aria-label={t('size')}>
                  {files.options.map((o, i) => <NativeSelectOption key={o.quant} value={o.quant}>{`${o.quant} · ${gigabytes(o.size)}${i === 0 ? ` · ${t('suggested')}` : ''}`}</NativeSelectOption>)}
                </NativeSelect>
                <Button type="button" disabled={busy || !quant} onClick={() => onDownload(pullName(open.repo, quant))}><Download />{t('download')}{size ? ` ${gigabytes(size)}` : ''}</Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function LocalModelsPanel({ saved, onSave, onClear, onCancel, saving }: {
  saved: SavedLocal | undefined;
  onSave: (setup: LocalSetup) => void;
  onClear?: () => void;
  onCancel?: () => void;
  saving: boolean;
}) {
  const t = useTranslations('local_models');
  // The same words as every other provider's dialog: "Models in chat", "Preferred model".
  const ts = useTranslations('settings');
  const id = useId();
  const [can, setCan] = useState<{ this_machine: boolean; search: boolean } | null>(null);
  const [servers, setServers] = useState<LocalServer[] | null>(null);
  const [server, setServer] = useState<LocalServer | null>(null);
  const [address, setAddress] = useState(saved?.endpoint ?? '');
  const [key, setKey] = useState(saved?.api_key ?? '');
  const [models, setModels] = useState<string[]>(saved?.models ?? []);
  const [first, setFirst] = useState(saved?.model ?? saved?.models?.[0] ?? '');
  const [options, setOptions] = useState<LocalOptions>(saved?.options ?? {});
  const [pulling, setPulling] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedHeaders = Object.keys(saved?.headers ?? {});
  const [network, setNetwork] = useState<ConnectionValue>(() => emptyConnection(savedHeaders, saved?.proxy ?? ''));
  const [profiles, setProfiles] = useState<Record<string, ModelProfile>>(saved?.profiles ?? {});
  const [rechecking, setRechecking] = useState<string[]>([]);
  const networkBody = () => ({
    headers: headersObject(network.headers),
    ca_cert: network.clear_ca_cert ? '' : network.ca_cert.trim() || null,
    proxy: network.proxy,
  });

  const look = useCallback(async (endpoint: string, apiKey: string) => {
    setLooking(true);
    setError(null);
    try {
      const found = await fetchApi<LocalServer>('local-models/look', json({
        endpoint, api_key: apiKey.startsWith('••') ? null : apiKey || null, ...networkBody(), use_saved: Boolean(saved?.endpoint),
      }));
      setServer(found);
      setAddress(found.endpoint);
    } catch (e) {
      setServer(null);
      setError(e instanceof Error ? e.message : t('not_found'));
    } finally {
      setLooking(false);
    }
  }, [t, network, saved?.endpoint]); // eslint-disable-line react-hooks/exhaustive-deps

  // Checking again: the results are saved with the server's setting when each model is done (minutes on a CPU).
  useEffect(() => {
    if (!rechecking.length) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      fetchApi<Record<string, SavedLocal | undefined>>('users/ai-provider-keys').then((all) => {
        const now = all?.ollama?.profiles ?? {};
        setProfiles(now);
        const left = rechecking.filter((m) => !now[m]?.checked_at || now[m]?.checked_at === profiles[m]?.checked_at);
        if (!left.length || Date.now() - started > 10 * 60_000) setRechecking([]);
      }).catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [rechecking]); // eslint-disable-line react-hooks/exhaustive-deps
  const checkAgain = () => {
    const chosen = (saved?.models ?? []).filter((m) => models.includes(m));
    fetchApi('users/ai-provider-keys/ollama/check', json({ models: chosen }))
      .then(() => setRechecking(chosen))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : t('search_failed')));
  };

  const detect = useCallback(async () => {
    setServers(null);
    const found = await fetchApi<{ servers: LocalServer[] }>('local-models/detect').then((r) => r.servers).catch(() => []);
    setServers(found);
    return found;
  }, []);

  useEffect(() => {
    let on = true;
    void (async () => {
      const what = await fetchApi<{ this_machine: boolean; search: boolean }>('local-models').catch(() => ({ this_machine: false, search: false }));
      if (!on) return;
      setCan(what);
      if (saved?.endpoint) void look(saved.endpoint, saved.api_key ?? '');
      if (!what.this_machine) return setServers([]);
      const found = await detect();
      if (on && !saved?.endpoint && found.length === 1) {
        setServer(found[0]!);
        setAddress(found[0]!.endpoint);
      }
    })();
    return () => {
      on = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (s: LocalServer) => {
    if (server && s.endpoint !== server.endpoint) {
      setModels([]);
      setFirst('');
    }
    setServer(s);
    setAddress(s.endpoint);
    setError(null);
  };
  const toggle = (model: string, on: boolean) => {
    const next = on ? [...models, model] : models.filter((m) => m !== model);
    setModels(next);
    if (!next.includes(first)) setFirst(next[0] ?? '');
  };
  const refresh = () => server && void look(server.endpoint, key);
  const number = (name: keyof LocalOptions, label: string, hint: string, placeholder: string) => (
    <Field>
      <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
      <Input id={`${id}-${name}`} type="number" inputMode="numeric" min={0} placeholder={placeholder} value={options[name] ?? ''}
        onChange={(e) => setOptions({ ...options, [name]: e.target.value === '' ? undefined : Number(e.target.value) })} />
      <FieldDescription>{hint}</FieldDescription>
    </Field>
  );

  if (!can) return <Skeleton className="h-40" />;
  const gone = models.filter((m) => server && !server.models.some((x) => x.id === m));

  return (
    <div className="flex flex-col gap-5">
      <RunningHere />
      {!can.this_machine ? (
        <>
          <Alert title={t('hosted_title')} action={<Button asChild size="sm" variant="outline"><a href={DESKTOP} target="_blank" rel="noreferrer"><Monitor />{t('get_desktop')}</a></Button>}>
            {t('hosted_body')}
          </Alert>
          {/* Something to explore before there is anything to connect: the open models that do well here. */}
          <section className="flex flex-col gap-2" aria-label={t('good_models')}>
            <span className="text-sm font-medium">{t('good_models')}</span>
            <ul className="m-0 flex list-none flex-col divide-y rounded-lg border p-0">
              {SUGGESTED.map((m) => (
                <li key={m.name} className="flex items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{m.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">{t(m.why)}</span>
                  </span>
                  <span className="text-xs tabular-nums text-muted-foreground">{gigabytes(m.size)}</span>
                  <a className="text-xs" href={`https://huggingface.co/models?search=${encodeURIComponent(m.label)}`} target="_blank" rel="noreferrer"><UiText s="Hugging Face" /></a>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <section className="flex flex-col gap-2" aria-label={t('found_here')}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{t('found_here')}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => void detect()}><RefreshCw />{t('look_again')}</Button>
          </div>
          {servers === null ? <Skeleton className="h-12" /> : servers.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{t('none_here')}</p> : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {servers.map((s) => (
                <button key={s.endpoint} type="button" aria-pressed={server?.endpoint === s.endpoint} onClick={() => pick(s)}
                  className="flex items-center gap-3 rounded-lg border bg-transparent p-3 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/10">
                  <Server className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{s.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{t('models_count', { count: s.models.length })}</span>
                  </span>
                  {server?.endpoint === s.endpoint ? <Check className="size-4 text-primary" aria-hidden /> : null}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void look(address, key); }}>
        <Field>
          <FieldLabel htmlFor={`${id}-address`}>{t(can.this_machine ? 'other_address' : 'address')}</FieldLabel>
          <div className="flex gap-2">
            <Input id={`${id}-address`} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={can.this_machine ? 'http://192.168.1.20:11434' : 'https://models.example.com'} />
            <Button type="submit" variant="outline" disabled={!address.trim() || looking}>{looking ? <Spinner /> : null}{t('connect')}</Button>
          </div>
        </Field>
        {error ? <p className="m-0 text-sm text-destructive" role="alert">{error}</p> : null}
        <details className="rounded-lg border px-3 py-2" open={Boolean(savedHeaders.length || saved?.has_ca_cert || saved?.proxy)}>
          <summary className="cursor-pointer text-sm font-medium">{t('company_network')}</summary>
          <div className="pb-2 pt-3">
            <ModelConnectionFields value={network} onChange={setNetwork} savedHeaderNames={savedHeaders} hasCaCert={saved?.has_ca_cert} />
          </div>
        </details>
      </form>

      {server ? (
        <section className="flex flex-col gap-2" aria-label={t('use_these')}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{ts('enabled_models_label')}</span>
            {saved?.endpoint && saved.endpoint === server.endpoint && (saved.models ?? []).some((m) => models.includes(m)) ? (
              <Button type="button" variant="ghost" size="sm" disabled={rechecking.length > 0} onClick={checkAgain}><RefreshCw />{t('check_again')}</Button>
            ) : null}
          </div>
          <ul className="m-0 flex max-h-64 list-none flex-col divide-y overflow-y-auto rounded-lg border p-0">
            {server.models.map((m) => {
              const on = models.includes(m.id);
              return (
                <li key={m.id} className="flex items-center gap-3 px-3 py-2">
                  <Checkbox id={`${id}-${m.id}`} checked={on} onCheckedChange={(v) => toggle(m.id, v === true)} />
                  <label htmlFor={`${id}-${m.id}`} className="min-w-0 flex-1 cursor-pointer text-sm" title={m.id}>
                    <span className="block truncate">{m.id}</span>
                    {/* What the automatic check found, once saved: it decides history size, time limits and Agent use. */}
                    {on && saved?.endpoint === server.endpoint && (saved?.models ?? []).includes(m.id) ? (
                      <ModelCheckLine profile={profiles[m.id]} checking={rechecking.includes(m.id)} />
                    ) : null}
                  </label>
                  {m.size ? <span className="text-xs tabular-nums text-muted-foreground">{gigabytes(m.size)}</span> : null}
                  {on ? null : server.kind === 'ollama' ? (
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={t('delete_model', { model: m.id })} onClick={() => dialog.confirm({
                      title: t('delete_model', { model: m.id }), content: t('delete_body'), okText: t('delete'), okType: 'danger',
                      onOk: () => fetchApi('local-models/remove', json({ endpoint: server.endpoint, name: m.id })).then(refresh),
                    })}><Trash2 /></Button>
                  ) : null}
                </li>
              );
            })}
            {server.models.length === 0 ? <li className="px-3 py-3 text-sm text-muted-foreground">{t('no_models', { server: server.name })}</li> : null}
          </ul>
          {gone.length ? <p className="m-0 text-xs text-muted-foreground">{t('gone', { models: gone.join(', ') })}</p> : null}
          {models.length ? (
            <Field>
              <FieldLabel htmlFor={`${id}-first`}>{ts('preferred_model_label')}</FieldLabel>
              <NativeSelect id={`${id}-first`} className="w-full" value={first} onChange={(e) => setFirst(e.target.value)}>
                {models.map((m) => <NativeSelectOption key={m} value={m}>{m}</NativeSelectOption>)}
              </NativeSelect>
              <FieldDescription>{ts('preferred_model_help')}</FieldDescription>
            </Field>
          ) : null}
          {server.kind !== 'ollama' ? <p className="m-0 text-xs text-muted-foreground">{t('add_there', { server: server.name })}</p> : null}
        </section>
      ) : null}

      {server?.kind === 'ollama' ? (
        <section className="flex flex-col gap-2" aria-label={t('add_model')}>
          <span className="text-sm font-medium">{t('add_model')}</span>
          {pulling ? (
            <Downloading key={pulling} endpoint={server.endpoint} name={pulling} onEnd={(ok) => {
              if (ok) {
                toggle(pulling, true);
                refresh();
                setPulling(null);
              }
            }} />
          ) : null}
          {can.search ? (
            <FindModel installed={server.models.map((m) => m.id)} busy={Boolean(pulling)} onDownload={(name) => {
              setPulling(null);
              fetchApi('local-models/pull', json({ endpoint: server.endpoint, name })).then(() => setPulling(name)).catch((e: unknown) => setError(e instanceof Error ? e.message : t('search_failed')));
            }} />
          ) : null}
        </section>
      ) : null}

      {server && server.kind !== 'ollama' ? (
        <section className="flex flex-col gap-2" aria-label={t('add_model')}>
          <span className="text-sm font-medium">{t('add_model')}</span>
          <VettedModels busy={false} installed={server.models.map((m) => m.id)} toFolder />
        </section>
      ) : null}

      {server ? (
        <details className="rounded-lg border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">{t('how_it_runs')}</summary>
          <div className="grid grid-cols-1 gap-4 pb-2 pt-3 sm:grid-cols-2">
            {server.kind === 'ollama' ? (
              <>
                {number('context', t('context'), t('context_hint'), '16384')}
                {number('gpu_layers', t('gpu_layers'), t('gpu_layers_hint'), t('automatic'))}
                {number('keep_alive_minutes', t('keep_loaded'), t('keep_loaded_hint'), '5')}
              </>
            ) : <p className="m-0 text-sm text-muted-foreground sm:col-span-2">{t('set_there', { server: server.name })}</p>}
            {number('max_tokens', t('max_tokens'), t('max_tokens_hint'), '8192')}
            <Field>
              <FieldLabel htmlFor={`${id}-key`}>{t('key')}</FieldLabel>
              <Input id={`${id}-key`} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t('key_none')} />
            </Field>
          </div>
        </details>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t pt-4">
        {saved?.endpoint && onClear ? <Button type="button" variant="ghost" className="text-destructive" onClick={onClear}>{t('turn_off')}</Button> : <span />}
        <span className="flex gap-2">
        {onCancel ? <Button type="button" variant="outline" onClick={onCancel}>{ts('cancel')}</Button> : null}
        <Button type="button" disabled={!server || models.length === 0 || saving}
          onClick={() => server && onSave({ endpoint: server.endpoint, kind: server.kind, api_key: key, models: [first, ...models.filter((m) => m !== first)].filter(Boolean), model: first, options, ...networkBody() })}>
          {saving ? <Spinner /> : null}{t('save')}
        </Button>
        </span>
      </div>
    </div>
  );
}
