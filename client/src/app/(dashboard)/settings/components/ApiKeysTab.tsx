import React, { useState, useEffect, useMemo, useCallback, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { Bot, ChevronLeft, ChevronRight, Copy, Eraser, Eye, EyeOff, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { getAiProviderLogo } from '@/config/aiProviders';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/utils/api';
import { getMcpUrl } from '@/utils/backendUrl';
import { PicturesSetting } from '@/components/ai/PicturesSetting';
import type { ApiKey } from '../types';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { asDynamicComponent } from '@/utils/asDynamicModule';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { isSelfHostDeploymentFromEnv } from '@/utils/deploymentMode';
import { notify } from '@/lib/ui/notify';
import type { TabComponentProps } from '../page';
import { Tabs, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { LocalModelsPanel, type LocalSetup } from '@/components/settings/LocalModelsPanel';
import { ModelAccessSettings, ModelServersSettings } from '@/ee';
import { dialog } from '@/lib/ui/dialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { ConfirmButton } from '@/components/aicser-ui/confirm';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Textarea } from '@/components/aicser-ui/textarea';
import { VERTEX_PENDING_KEY, startGoogleSignIn, startOpenRouterSignIn, takeVertexPending, type VertexPending } from '@/lib/modelSignIn';
import { Separator } from '@/components/aicser-ui/separator';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';

const ModelSelectorFallback = () => null;
const ModelSelector = dynamic(
  () =>
    import('@/components/ai/ModelSelector/ModelSelector').then((m) =>
      asDynamicComponent(m.ModelSelector ?? m.default, ModelSelectorFallback),
    ),
  { ssr: false },
);

/** Suggested model ids per AI provider; the provider's newest models are added to them from today's public list. */
type ProviderModelDef = {
  value: string;
  /** The model's own name, the same in every language; or a message key. */
  name?: string;
  labelKey?: string;
  suffix?: 'default' | 'latest';
};

const OPENAI_AZURE_MODEL_DEFS: ProviderModelDef[] = [
  { value: 'gpt-6-luna', name: 'GPT-6 Luna', suffix: 'default' },
  { value: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' },
  { value: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
  { value: 'gpt-6.2-astra', name: 'GPT-6.2 Astra' },
];

const PROVIDER_MODEL_DEFS: Record<string, ProviderModelDef[]> = {
  openai: OPENAI_AZURE_MODEL_DEFS,
  azure_openai: OPENAI_AZURE_MODEL_DEFS,
  anthropic: [
    { value: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', suffix: 'default' },
    { value: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
    { value: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
    { value: 'claude-fable-5-2', name: 'Claude Fable 5.2' },
  ],
  google: [
    { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', suffix: 'default' },
    { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
    { value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
    { value: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite' },
  ],
  deepseek: [
    { value: 'deepseek-flash', name: 'DeepSeek Flash', suffix: 'default' },
    { value: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
  ],
  // OpenRouter fronts hundreds of vendor/model slugs (e.g. "z-ai/glm-4.6") — no small
  // fixed list covers it, so these are the presets called out explicitly; anything
  // else goes through the custom-model field below.
  openrouter: [
    { value: 'openai/gpt-6-luna', name: 'GPT-6 Luna', suffix: 'default' },
    { value: 'qwen/qwen3.8-27b', labelKey: 'ai_model_qwen3_8_27b' },
    { value: 'z-ai/glm-5.2', labelKey: 'ai_model_glm_5_2' },
    { value: 'qwen/qwen3.8-flash', labelKey: 'ai_model_qwen3_8_flash' },
    { value: 'qwen/qwen3.8-max-prime', name: 'Qwen3.8 Max Prime' },
    { value: 'meta/muse-glimmer-30b', labelKey: 'ai_model_muse_glimmer_30b' },
  ],
};

function modelsFromProviderKey(key: { model?: string; models?: string[] } | undefined): string[] {
  if (!key) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const mid of key.models ?? []) {
    const id = String(mid || '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  const legacy = String(key.model || '').trim();
  if (legacy && !seen.has(legacy)) {
    out.unshift(legacy);
  }
  return out;
}

function defaultPresetForProvider(provider: string): string | undefined {
  const defs = PROVIDER_MODEL_DEFS[provider] ?? [];
  return defs.find((d) => d.suffix === 'default')?.value ?? defs[0]?.value;
}

function buildProviderModelLabel(translate: (key: string) => string, def: ProviderModelDef): string {
  const base = def.name ?? (def.labelKey ? translate(def.labelKey) : def.value);
  if (def.suffix === 'default') return `${base}${translate('ai_model_default_suffix')}`;
  if (def.suffix === 'latest') return `${base}${translate('ai_model_latest_suffix')}`;
  return base;
}

const PROVIDER_I18N_KEYS: Record<string, { nameKey: string; descKey: string }> = {
  openai: { nameKey: 'api_keys_provider_name_openai', descKey: 'api_keys_provider_desc_openai' },
  anthropic: { nameKey: 'api_keys_provider_name_anthropic', descKey: 'api_keys_provider_desc_anthropic' },
  azure_openai: { nameKey: 'api_keys_provider_name_azure', descKey: 'api_keys_provider_desc_azure' },
  google: { nameKey: 'api_keys_provider_name_google', descKey: 'api_keys_provider_desc_google' },
  deepseek: { nameKey: 'api_keys_provider_name_deepseek', descKey: 'api_keys_provider_desc_deepseek' },
  openrouter: { nameKey: 'api_keys_provider_name_openrouter', descKey: 'api_keys_provider_desc_openrouter' },
  ollama: { nameKey: 'api_keys_provider_name_ollama', descKey: 'api_keys_provider_desc_ollama' },
  bedrock: { nameKey: 'api_keys_provider_name_bedrock', descKey: 'api_keys_provider_desc_bedrock' },
  vertex: { nameKey: 'api_keys_provider_name_vertex', descKey: 'api_keys_provider_desc_vertex' },
};

const PROVIDER_CARD_ORDER = ['openai', 'anthropic', 'google', 'azure_openai', 'bedrock', 'vertex', 'deepseek', 'openrouter', 'ollama'] as const;

/** Signing in by the company's identity instead of a pasted key (server: ai/services/cloud_auth.py). */
const CLOUD_AUTH: Record<string, string[]> = {
  bedrock: ['role', 'keys', 'assume_role'],
  vertex: ['google_signin', 'workload', 'service_account'],
  azure_openai: ['key', 'identity'],
};
type Cloud = Record<string, string>;
const needsKey = (provider: string | null, cloud: Cloud) =>
  provider !== 'ollama' && provider !== 'bedrock' && provider !== 'vertex' && !(provider === 'azure_openai' && cloud.auth === 'identity');
const cloudFromSaved = (provider: string, saved: Record<string, unknown> | undefined): Cloud => {
  const keep = ['region', 'auth', 'access_key_id', 'role_arn', 'project', 'location', 'client_id'];
  const out: Cloud = { auth: CLOUD_AUTH[provider]?.[0] ?? '' };
  for (const k of keep) if (typeof saved?.[k] === 'string' && saved[k]) out[k] = saved[k] as string;
  return out;
};

const API_KEY_PAGE_SIZE = 10;

function RowPager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  if (total <= 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safe = Math.min(page, pages - 1);
  const start = safe * pageSize + 1;
  const end = Math.min(total, (safe + 1) * pageSize);
  return (
    <div className="flex items-center justify-end gap-2">
      <span className="text-sm text-muted-foreground">{start}–{end} / {total}</span>
      <Button type="button" variant="outline" size="icon" aria-label="Previous" disabled={safe <= 0} onClick={() => onPage(safe - 1)}>
        <ChevronLeft />
      </Button>
      <Button type="button" variant="outline" size="icon" aria-label="Next" disabled={safe >= pages - 1} onClick={() => onPage(safe + 1)}>
        <ChevronRight />
      </Button>
    </div>
  );
}

/** `only` shows one part on its own: AI provider keys live in AI setup, personal API tokens in Security. */
/** Region, project and how Aicser signs in (the machine's own identity, keys, or a role to assume). Saved secrets
 * are never sent back: a blank field keeps them. */
function CloudSignInFields({ provider, cloud, saved, onChange, projects }: {
  provider: string; cloud: Cloud; saved?: Record<string, unknown>; onChange: (next: Cloud) => void;
  /** After Google sign-in: the person's Cloud projects to pick from. */
  projects?: { id: string; name: string }[];
}) {
  const t = useTranslations('settings');
  const set = (k: string, v: string) => onChange({ ...cloud, [k]: v });
  const text = (k: string, label: string, placeholder: string, hint?: string, secret = false) => (
    <Field>
      <FieldLabel htmlFor={`cloud-${k}`}>{label}</FieldLabel>
      <Input id={`cloud-${k}`} autoComplete="off" type={secret ? 'password' : 'text'} value={cloud[k] ?? ''}
        placeholder={secret && saved?.[`has_${k}`] ? t('cloud_saved_secret') : placeholder} onChange={(e) => set(k, e.target.value)} />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  );
  const auth = cloud.auth || CLOUD_AUTH[provider][0];
  return (
    <div className="flex flex-col gap-4">
      {provider === 'bedrock' ? text('region', t('cloud_region'), 'us-east-1') : null}
      {provider === 'vertex' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {projects?.length ? (
            <Field>
              <FieldLabel htmlFor="cloud-project">{t('cloud_project')}</FieldLabel>
              <NativeSelect id="cloud-project" className="w-full" value={cloud.project ?? ''} onChange={(e) => set('project', e.target.value)}>
                {projects.map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.name === p.id ? p.id : `${p.name} (${p.id})`}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
          ) : text('project', t('cloud_project'), 'my-project-id')}
          {text('location', t('cloud_location'), 'us-central1')}
        </div>
      ) : null}
      <Field>
        <FieldLabel htmlFor="cloud-auth">{t('cloud_signin')}</FieldLabel>
        <NativeSelect id="cloud-auth" className="w-full" value={auth} onChange={(e) => set('auth', e.target.value)}>
          {CLOUD_AUTH[provider].map((a) => <NativeSelectOption key={a} value={a}>{t(`cloud_signin_${a}`)}</NativeSelectOption>)}
        </NativeSelect>
        <FieldDescription>{t(`cloud_signin_${auth}_hint`)}</FieldDescription>
      </Field>
      {provider === 'bedrock' && auth !== 'role' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {text('access_key_id', t('cloud_access_key_id'), 'AKIA…')}
          {text('secret_access_key', t('cloud_secret_access_key'), '', undefined, true)}
        </div>
      ) : null}
      {provider === 'bedrock' && auth === 'assume_role' ? text('role_arn', t('cloud_role_arn'), 'arn:aws:iam::123456789012:role/aicser') : null}
      {provider === 'vertex' && auth === 'google_signin' ? (
        <div className="flex items-center gap-2">
          <span className="flex-1 text-sm text-muted-foreground">
            {cloud.signin ? t('cloud_google_signed_in') : saved?.has_service_account_json && saved?.auth === 'google_signin' ? t('cloud_google_saved') : t('cloud_google_not_yet')}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => void startGoogleSignIn().catch((e: unknown) => notify.error(e instanceof Error ? e.message : String(e)))}>
            {t('cloud_google_signin')}
          </Button>
        </div>
      ) : null}
      {provider === 'vertex' && auth === 'service_account' ? (
        <Field>
          <FieldLabel htmlFor="cloud-sa">{t('cloud_service_account_json')}</FieldLabel>
          <Textarea id="cloud-sa" rows={4} className="font-mono text-xs" spellCheck={false} value={cloud.service_account_json ?? ''}
            placeholder={saved?.has_service_account_json ? t('cloud_saved_secret') : '{ "type": "service_account", … }'}
            onChange={(e) => set('service_account_json', e.target.value)} />
        </Field>
      ) : null}
      {provider === 'azure_openai' && auth === 'identity' ? text('client_id', t('cloud_client_id'), '00000000-0000-0000-0000-000000000000', t('cloud_client_id_hint')) : null}
    </div>
  );
}

export const ApiKeysTab: React.FC<TabComponentProps & { only?: 'providers' | 'platform' }> = ({ onSetAction, only }) => {
  const t = useTranslations('settings');
  // Self-hosted: the shared AI account's balance, read hourly by the server (provider_watch.py), shown before it runs out.
  const balanceQ = useQuery({ queryKey: ['ai', 'balance'], queryFn: () => fetchApi<{ platform_balance?: { left: number | null; low: boolean } | null }>('ai/availability?validate=false'),
    staleTime: 10 * 60_000, retry: false });
  const balance = balanceQ.data?.platform_balance ?? null;

  const message = notify;
  const router = useRouter();
  const searchParams = useSearchParams();
  // 'ai-model' is a legacy subtab key from before "Default AI Model" was folded into
  // "AI Providers" below — still accepted so old deep links/bookmarks land somewhere valid.
  const apiSubTabKeys = ['platform', 'providers', 'ai-model'] as const;
  const activeApiTab = useMemo(() => {
    if (only) return only;
    const requested = searchParams?.get('subtab');
    if (requested === 'ai-model') return 'providers';
    if (requested && apiSubTabKeys.includes(requested as (typeof apiSubTabKeys)[number])) {
      return requested;
    }
    return 'providers';
  }, [searchParams, only]);
  const [apiKeyName, setApiKeyName] = useState('');
  const [apiKeyNameError, setApiKeyNameError] = useState<string | null>(null);
  const [createdKeyOnce, setCreatedKeyOnce] = useState<{ name: string; key: string } | null>(null);
  const [providerApiKey, setProviderApiKey] = useState('');
  const [providerEndpoint, setProviderEndpoint] = useState('');
  const [providerWorkspaceId, setProviderWorkspaceId] = useState('');
  const [preferredModel, setPreferredModel] = useState<string | undefined>(undefined);
  const [providerFieldErrors, setProviderFieldErrors] = useState<{ api_key?: string; endpoint?: string }>({});
  const [showProviderSecret, setShowProviderSecret] = useState(false);
  const [cloud, setCloud] = useState<Cloud>({});

  const {
    apiKeys,
    providerApiKeys,
    loading,
    showProviderKeyModal,
    editingProvider,
    setShowProviderKeyModal,
    setEditingProvider,
    loadApiKeys,
    createApiKey,
    deleteApiKey,
    loadProviderApiKeys,
    saveProviderKey,
    deleteProviderKey,
  } = useSettingsStore();

  const [showCreateModal, setShowCreateModal] = useState(false);
  /** Bumps ModelSelector to refetch /api/ai/models after provider key save */
  const [aiModelsReloadNonce, setAiModelsReloadNonce] = useState(0);
  /** Enabled model ids for the provider currently being edited */
  const [enabledModels, setEnabledModels] = useState<string[]>([]);
  const [customModelDraft, setCustomModelDraft] = useState('');
  const [clearingProvider, setClearingProvider] = useState(false);
  const [apiKeyPage, setApiKeyPage] = useState(0);

  useEffect(() => {
    loadApiKeys();
    loadProviderApiKeys();
  }, [loadApiKeys, loadProviderApiKeys]);

  const providers = useMemo(
    () =>
      PROVIDER_CARD_ORDER.map((key) => {
        const { nameKey, descKey } = PROVIDER_I18N_KEYS[key];
        return {
          name: t(nameKey),
          key,
          description: t(descKey),
          comingSoon: false,
        };
      }),
    [t]
  );

  const editingProviderDisplayName = editingProvider
    ? t(PROVIDER_I18N_KEYS[editingProvider]?.nameKey ?? 'unknown')
    : '';

  const providerPresetDefs = useMemo(() => {
    if (!editingProvider) return [];
    return PROVIDER_MODEL_DEFS[editingProvider] ?? [];
  }, [editingProvider]);

  // The provider's newest models, from today's public list; the tested suggestions above stay first.
  const [latestModels, setLatestModels] = useState<Record<string, { id: string; name: string }[]>>({});
  useEffect(() => {
    if (!editingProvider) return;
    let cancelled = false;
    void fetchApi('api/ai/models/latest')
      .then((res: Response) => (res.ok ? res.json() : null))
      .then((data: { providers?: Record<string, { id: string; name: string }[]> } | null) => {
        if (!cancelled && data?.providers) setLatestModels(data.providers);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [editingProvider]);
  const newestDefs = useMemo(
    () => (latestModels[editingProvider ?? ''] ?? []).filter((m) => !providerPresetDefs.some((d) => d.value === m.id)),
    [latestModels, editingProvider, providerPresetDefs],
  );

  const addEnabledModel = useCallback((raw: string) => {
    const id = raw.trim();
    if (!id) return;
    setEnabledModels((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const removeEnabledModel = useCallback((id: string) => {
    setEnabledModels((prev) => prev.filter((m) => m !== id));
  }, []);

  const closeCreateModal = () => {
    setShowCreateModal(false);
    setApiKeyName('');
    setApiKeyNameError(null);
  };

  const closeProviderModal = () => {
    setShowProviderKeyModal(false);
    setEditingProvider(null);
    setEnabledModels([]);
    setCustomModelDraft('');
    setProviderApiKey('');
    setProviderEndpoint('');
    setProviderWorkspaceId('');
    setPreferredModel(undefined);
    setProviderFieldErrors({});
    setShowProviderSecret(false);
  };

  const handleCreateApiKey = async (event: FormEvent) => {
    event.preventDefault();
    if (!apiKeyName) {
      setApiKeyNameError(t('api_key_name_required'));
      return;
    }
    try {
      const created = await createApiKey({ name: apiKeyName });
      closeCreateModal();
      if (created?.key) {
        setCreatedKeyOnce({ name: created.name || t('api_key_default_display_name'), key: created.key });
      } else {
        message.success(t('api_key_created'));
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : t('api_key_create_failed');
      message.error(msg);
    }
  };

  const handleDeleteApiKey = async (keyId: string) => {
    try {
      await deleteApiKey(keyId);
      message.success(t('api_key_deleted'));
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : t('api_key_delete_failed');
      message.error(msg);
    }
  };

  const handleOpenProviderKeyModal = (provider: string) => {
    setEditingProvider(provider);
    setShowProviderKeyModal(true);
    setCustomModelDraft('');
    setProviderFieldErrors({});
    setShowProviderSecret(false);
    const existingKey = providerApiKeys[provider];
    const existingModels = modelsFromProviderKey(existingKey);
    setCloud(cloudFromSaved(provider, existingKey as Record<string, unknown> | undefined));
    if (existingKey) {
      setEnabledModels(existingModels);
      setProviderApiKey(existingKey.api_key ?? '');
      setProviderEndpoint(existingKey.endpoint ?? '');
      setProviderWorkspaceId(existingKey.workspace_id ?? '');
      setPreferredModel(existingModels[0]);
    } else {
      setProviderApiKey('');
      setProviderWorkspaceId('');
      setProviderEndpoint(provider === 'ollama' ? 'http://ollama:11434' : '');
      if (provider === 'ollama') {
        setEnabledModels([]);
        setPreferredModel(undefined);
      } else {
        const preset = defaultPresetForProvider(provider);
        if (preset) {
          setEnabledModels([preset]);
          setPreferredModel(preset);
        } else {
          setEnabledModels([]);
          setPreferredModel(undefined);
        }
      }
    }
  };

  // Back from Google sign-in for Vertex AI (/settings/model-signin): the Vertex dialog, signed in, to pick a project.
  const [vertexPending, setVertexPending] = useState<VertexPending | null>(null);
  useEffect(() => {
    if (searchParams?.get('open') !== 'vertex') return;
    const pending = takeVertexPending();
    sessionStorage.removeItem(VERTEX_PENDING_KEY);
    router.replace('/settings?tab=ai-providers', { scroll: false });
    if (!pending) return;
    setVertexPending(pending);
    handleOpenProviderKeyModal('vertex');
    setCloud((c) => ({ ...c, auth: 'google_signin', signin: pending.signin, project: pending.projects.some((p) => p.id === c.project) ? c.project : pending.projects[0]?.id ?? '',
      location: c.location || 'us-central1' }));
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleClearProviderKey = async () => {
    if (!editingProvider) return;
    setClearingProvider(true);
    try {
      await deleteProviderKey(editingProvider);
      setAiModelsReloadNonce((n) => n + 1);
      closeProviderModal();
      message.success(t('provider_config_cleared'));
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : t('provider_config_clear_failed');
      message.error(msg);
    } finally {
      setClearingProvider(false);
    }
  };

  const handleSaveProviderKey = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingProvider) return;
    const errors: { api_key?: string; endpoint?: string } = {};
    if (needsKey(editingProvider, cloud) && !providerApiKey) errors.api_key = t('api_key_enter_required');
    if ((editingProvider === 'azure_openai' || editingProvider === 'ollama') && !providerEndpoint) {
      errors.endpoint = editingProvider === 'ollama' ? t('ollama_endpoint_required') : t('azure_endpoint_required');
    }
    setProviderFieldErrors(errors);
    if (errors.api_key || errors.endpoint) return;

    const modelsToSave = [...enabledModels];
    if (editingProvider === 'ollama' && modelsToSave.length === 0) {
      message.warning(t('ollama_models_required'));
      return;
    }
    let preferred = (enabledModels.length > 0 ? preferredModel || '' : '').trim();
    if (preferred && !modelsToSave.includes(preferred)) {
      modelsToSave.unshift(preferred);
    }
    if (!preferred && modelsToSave.length) {
      preferred = modelsToSave[0];
    }
    // Prefer preferred first in the list for stable byok_{provider} id.
    const ordered =
      preferred && modelsToSave.includes(preferred)
        ? [preferred, ...modelsToSave.filter((m) => m !== preferred)]
        : modelsToSave;

    const savedProvider = editingProvider;
    const showEndpoint = savedProvider === 'azure_openai' || savedProvider === 'ollama';
    try {
      await saveProviderKey(savedProvider, {
        api_key: savedProvider === 'ollama' ? '' : providerApiKey,
        model: preferred || ordered[0] || '',
        models: ordered,
        endpoint: showEndpoint ? providerEndpoint : undefined,
        workspace_id: savedProvider === 'anthropic' ? providerWorkspaceId : undefined,
        ...(CLOUD_AUTH[savedProvider] ? { cloud } : {}),
      });
      setAiModelsReloadNonce((n) => n + 1);
      closeProviderModal();

      const byokModels = useSettingsStore
        .getState()
        .availableModels.filter((m) => m.provider === savedProvider && m.id.startsWith('byok_'));
      const probe = byokModels[0];
      if (probe) {
        try {
          const status = await fetchApi(`/ai/model-status?model_id=${probe.id}`);
          if (status?.success === false || status?.available === false) {
            message.warning(t('api_key_saved_but_invalid'));
          } else {
            message.success(t('api_key_provider_saved'));
          }
        } catch {
          message.success(t('api_key_provider_saved'));
        }
      } else {
        message.success(t('api_key_provider_saved'));
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : t('api_keys_provider_save_failed');
      message.error(msg);
    }
  };

  const saveLocalModels = async (setup: LocalSetup) => {
    try {
      await saveProviderKey('ollama', { ...setup, api_key: setup.api_key.startsWith('••') ? '' : setup.api_key });
      setAiModelsReloadNonce((n) => n + 1);
      closeProviderModal();
      message.success(t('api_key_provider_saved'));
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : t('api_keys_provider_save_failed'));
    }
  };

  const commitCustomModel = () => {
    const id = customModelDraft.trim();
    if (!id) return;
    addEnabledModel(id);
    if (!preferredModel) setPreferredModel(id);
    setCustomModelDraft('');
  };

  const copyText = (value: string) => {
    void navigator.clipboard.writeText(value);
    message.success(t('copied_to_clipboard'));
  };

  // Register "Create Key" in page header only on the platform keys tab
  useEffect(() => {
    onSetAction?.(
      activeApiTab === 'platform' ? (
        <AicserUi>
          <Button type="button" onClick={() => setShowCreateModal(true)}>
            <Plus />
            {t('create_api_key')}
          </Button>
        </AicserUi>
      ) : null
    );
  }, [activeApiTab, onSetAction, t]);

  const handleApiTabChange = useCallback(
    (nextKey: string) => {
      const params = new URLSearchParams(searchParams?.toString());
      params.set('tab', 'api-keys');
      params.set('subtab', nextKey);
      router.replace(`/settings?${params.toString()}`, { scroll: false });
    },
    [router, searchParams]
  );

  const apiKeyPageSafe = Math.min(apiKeyPage, Math.max(0, Math.ceil(apiKeys.length / API_KEY_PAGE_SIZE) - 1));
  const apiKeyRows = apiKeys.slice(apiKeyPageSafe * API_KEY_PAGE_SIZE, (apiKeyPageSafe + 1) * API_KEY_PAGE_SIZE);
  const preferredChoices = preferredModel && !enabledModels.includes(preferredModel)
    ? [preferredModel, ...enabledModels]
    : enabledModels;

  const statusBadge = (status?: string) => {
    const label = status?.toUpperCase() || t('unknown');
    if (status === 'active') {
      return <Badge className="border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">{label}</Badge>;
    }
    if (status === 'expired') return <Badge variant="warning">{label}</Badge>;
    return <Badge variant="destructive">{label}</Badge>;
  };

  const ownKeySet = providers.some((p) => Boolean(providerApiKeys[p.key]));
  const providersPanel = (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        {/* On the hosted service answers run on the built-in models until a key of the organization's own is
            set: say so, instead of every provider reading "Not set" while answers still come back. */}
        {!isSelfHostDeploymentFromEnv() ? (
          <div className="flex w-full items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
            <Bot className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium leading-snug">{t('builtin_ai_name')}</div>
              <p className="m-0 text-xs text-muted-foreground">{t('builtin_ai_desc')}</p>
            </div>
            <Badge variant={ownKeySet ? 'outline' : 'secondary'}>
              {ownKeySet ? t('builtin_ai_included') : t('builtin_ai_in_use')}
            </Badge>
          </div>
        ) : null}
        {providers.map((provider) => {
          const logo = getAiProviderLogo(provider.key);
          const configured = providerApiKeys[provider.key];
          return (
            <button
              key={provider.key}
              type="button"
              disabled={provider.comingSoon}
              onClick={() => !provider.comingSoon && handleOpenProviderKeyModal(provider.key)}
              className={`flex w-full items-center gap-3 rounded-lg border bg-card px-3 py-2.5 text-left ${provider.comingSoon ? 'cursor-default opacity-60' : 'hover:bg-muted'}`}
            >
              {logo ? (
                <img src={logo} alt="" width={20} height={20} className="size-5 shrink-0 rounded-sm object-contain" />
              ) : (
                <Bot className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium leading-snug">{provider.name}</div>
                <p className="m-0 text-xs text-muted-foreground">{provider.description}</p>
              </div>
              {provider.comingSoon ? (
                <Badge variant="outline">{t('coming_soon')}</Badge>
              ) : configured ? (
                <Badge className="border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  {(() => {
                    const n = modelsFromProviderKey(configured).length;
                    return n > 0 ? t('configured_with_models', { count: n }) : t('configured');
                  })()}
                </Badge>
              ) : (
                <Badge variant="outline">{t('not_set')}</Badge>
              )}
            </button>
          );
        })}
      </div>
      {/* Self-hosted, admins: the installation's own model servers (renders nothing for anyone else). */}
      <ModelServersSettings />
      {/* Admins: who may choose which model (renders nothing for anyone else). */}
      <ModelAccessSettings />
      <Separator className="my-2" />
      <ModelSelector
        persistPreference
        reloadNonce={aiModelsReloadNonce}
        onSaved={() => message.success(t('model_preference_saved'))}
        onSaveFailed={() => message.error(t('model_preference_not_saved'))}
      />
      <PicturesSetting />
    </div>
  );

  const platformPanel = (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-muted-foreground">{t('platform_api_keys_desc')}</p>
      {isEnterpriseEdition() ? (
        <Alert variant="info" title={t('platform_api_keys_mcp_title')}>
          <span>{t('platform_api_keys_mcp_desc')} </span>
          <span className="mt-1 inline-flex flex-wrap items-center gap-1">
            <code className="rounded bg-muted px-1 py-0.5 text-xs">{getMcpUrl()}</code>
            <Button type="button" variant="ghost" size="icon" aria-label={t('copy_key')} onClick={() => copyText(getMcpUrl())}>
              <Copy />
            </Button>
          </span>
        </Alert>
      ) : null}
      {loading ? (
        <div className="flex justify-center py-2">
          <Spinner />
        </div>
      ) : null}
      {!loading && apiKeys.length === 0 ? <Empty /> : null}
      {apiKeys.length > 0 ? (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('name')}</TableHead>
                <TableHead>{t('api_key')}</TableHead>
                <TableHead>{t('created_at')}</TableHead>
                <TableHead>{t('last_used')}</TableHead>
                <TableHead>{t('status')}</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">{t('col_actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {apiKeyRows.map((record) => (
                <TableRow key={record.id}>
                  <TableCell>{record.name}</TableCell>
                  <TableCell>
                    {/* RELIABILITY: the list endpoint (GET /users/api-keys) never returns the
                        real secret — the backend masks it before storing (mask_key(secret)),
                        by design (the full key is shown exactly once, at creation). Show that
                        masked value as-is. Never log it. */}
                    <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{record.key}</code>
                  </TableCell>
                  <TableCell>{record.created_at ? new Date(record.created_at).toLocaleDateString() : t('profile_na')}</TableCell>
                  <TableCell>{record.last_used ? new Date(record.last_used).toLocaleDateString() : t('never')}</TableCell>
                  <TableCell>{statusBadge(record.status)}</TableCell>
                  <TableCell className="text-right">
                    <ConfirmButton
                      variant="destructive"
                      size="icon"
                      aria-label={t('api_key_delete_confirm_title')}
                      confirmation={{
                        title: t('api_key_delete_confirm_title'),
                        description: t('api_key_delete_confirm_desc'),
                        okText: t('yes'),
                        cancelText: t('no'),
                      }}
                      onConfirm={() => void handleDeleteApiKey(record.id)}
                    >
                      <Trash2 />
                    </ConfirmButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <RowPager page={apiKeyPageSafe} pageSize={API_KEY_PAGE_SIZE} total={apiKeys.length} onPage={setApiKeyPage} />
        </>
      ) : null}
    </div>
  );

  return (
    <AicserUi>
      <Card>
        <CardContent className="flex flex-col gap-4">
          {!only ? (
            <Tabs value={activeApiTab} onValueChange={handleApiTabChange}>
              <TabsList>
                <TabsTrigger value="providers">{t('ai_providers_tab')}</TabsTrigger>
                <TabsTrigger value="platform">{t('platform_api_keys')}</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
          {activeApiTab !== 'platform' && balance?.low ? (
            <Alert variant="warning" title={balance.left == null ? t('ai_balance_unusable') : t('ai_balance_low', { left: balance.left.toFixed(2) })} />
          ) : null}
          {activeApiTab === 'platform' ? platformPanel : providersPanel}
        </CardContent>
      </Card>

      <Dialog open={!!createdKeyOnce} onOpenChange={(open) => { if (!open) setCreatedKeyOnce(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('api_key_created_title')}</DialogTitle>
          </DialogHeader>
          {createdKeyOnce ? (
            <div className="flex flex-col gap-3">
              <Alert variant="warning" title={t('api_key_store_securely')} />
              <span className="font-medium">{createdKeyOnce.name}</span>
              <div className="break-all font-mono text-xs">{createdKeyOnce.key}</div>
            </div>
          ) : null}
          <DialogFooter className="flex-row justify-end">
            <Button
              type="button"
              onClick={() => {
                if (createdKeyOnce?.key) copyText(createdKeyOnce.key);
              }}
            >
              <Copy />
              {t('copy_key')}
            </Button>
            <Button type="button" variant="outline" onClick={() => setCreatedKeyOnce(null)}>{t('done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showCreateModal} onOpenChange={(open) => { if (!open) closeCreateModal(); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('create_api_key')}</DialogTitle>
          </DialogHeader>
          <form className="flex flex-col gap-4" onSubmit={(event) => void handleCreateApiKey(event)}>
            <Field data-invalid={apiKeyNameError ? true : undefined}>
              <FieldLabel htmlFor="platform-api-key-name">{t('api_key_name')}</FieldLabel>
              <Input
                id="platform-api-key-name"
                placeholder={t('api_key_name_placeholder')}
                value={apiKeyName}
                aria-invalid={apiKeyNameError ? true : undefined}
                onChange={(event) => {
                  setApiKeyName(event.target.value);
                  setApiKeyNameError(null);
                }}
              />
              <FieldError>{apiKeyNameError}</FieldError>
            </Field>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={closeCreateModal}>{t('cancel')}</Button>
              <Button type="submit" disabled={loading}>
                {loading ? <Spinner /> : null}
                {t('create_key')}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={showProviderKeyModal} onOpenChange={(open) => { if (!open) closeProviderModal(); }}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingProvider === 'ollama'
                ? t('configure_local_models')
                : t('configure_provider_api_key', { provider: editingProviderDisplayName })}
            </DialogTitle>
          </DialogHeader>
          {editingProvider === 'ollama' ? (
            <LocalModelsPanel
              saved={providerApiKeys.ollama}
              saving={loading}
              onSave={(setup) => void saveLocalModels(setup)}
              onCancel={closeProviderModal}
              onClear={() => dialog.confirm({
                title: t('provider_clear_confirm_title'), content: t('provider_clear_confirm_desc'), okText: t('yes'), cancelText: t('no'), okType: 'danger',
                onOk: () => handleClearProviderKey(),
              })}
            />
          ) : (
          <form className="flex flex-col gap-4" onSubmit={(event) => void handleSaveProviderKey(event)}>
            {editingProvider && CLOUD_AUTH[editingProvider] ? (
              <CloudSignInFields provider={editingProvider} cloud={cloud} saved={providerApiKeys[editingProvider] as Record<string, unknown> | undefined}
                onChange={setCloud} projects={vertexPending?.projects} />
            ) : null}
            {editingProvider === 'openrouter' ? (
              <div className="flex flex-col gap-1.5 rounded-lg border p-3">
                <Button type="button" variant="outline" className="self-start" onClick={() => void startOpenRouterSignIn()}>
                  {t('signin_openrouter')}
                </Button>
                <p className="m-0 text-xs text-muted-foreground">{t('signin_openrouter_hint')}</p>
              </div>
            ) : null}
            {needsKey(editingProvider, cloud) ? (
              <Field data-invalid={providerFieldErrors.api_key ? true : undefined}>
                <FieldLabel htmlFor="provider-api-key">{t('api_key')}</FieldLabel>
                <div className="flex gap-2">
                  <Input
                    id="provider-api-key"
                    type={showProviderSecret ? 'text' : 'password'}
                    placeholder={t('api_key_placeholder')}
                    autoComplete="off"
                    value={providerApiKey}
                    aria-invalid={providerFieldErrors.api_key ? true : undefined}
                    onChange={(event) => {
                      setProviderApiKey(event.target.value);
                      setProviderFieldErrors((errors) => ({ ...errors, api_key: undefined }));
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={t('api_key')}
                    aria-pressed={showProviderSecret}
                    onClick={() => setShowProviderSecret((shown) => !shown)}
                  >
                    {showProviderSecret ? <EyeOff /> : <Eye />}
                  </Button>
                </div>
                <FieldDescription>{t('api_key_stored_securely')}</FieldDescription>
                <FieldError>{providerFieldErrors.api_key}</FieldError>
              </Field>
            ) : null}
            {editingProvider === 'azure_openai' ? (
              <Field data-invalid={providerFieldErrors.endpoint ? true : undefined}>
                <FieldLabel htmlFor="provider-endpoint">{t('endpoint_url')}</FieldLabel>
                <div className="flex gap-2">
                  <Input
                    id="provider-endpoint"
                    type="url"
                    autoComplete="off"
                    placeholder={t('azure_endpoint_placeholder')}
                    value={providerEndpoint}
                    aria-invalid={providerFieldErrors.endpoint ? true : undefined}
                    onChange={(event) => {
                      setProviderEndpoint(event.target.value);
                      setProviderFieldErrors((errors) => ({ ...errors, endpoint: undefined }));
                    }}
                    className="min-w-0 flex-1"
                  />
                </div>
                <FieldError>{providerFieldErrors.endpoint}</FieldError>
              </Field>
            ) : null}

            <Field>
              <FieldLabel>
                {t('enabled_models_label')}
              </FieldLabel>
              <div className="flex min-h-7 flex-wrap gap-1.5">
                {enabledModels.length === 0 ? (
                  <p className="m-0 text-xs text-muted-foreground">{t('enabled_models_empty')}</p>
                ) : (
                  enabledModels.map((id) => (
                    <Badge key={id} variant="secondary" className="h-auto gap-1 overflow-visible py-0.5 pr-1">
                      {id}
                      <button
                        type="button"
                        className="rounded-full text-muted-foreground hover:text-foreground"
                        aria-label={id}
                        onClick={() => {
                          removeEnabledModel(id);
                          if (preferredModel === id) {
                            setPreferredModel(enabledModels.filter((model) => model !== id)[0]);
                          }
                        }}
                      >
                        <X className="size-3" />
                      </button>
                    </Badge>
                  ))
                )}
              </div>
              {providerPresetDefs.length + newestDefs.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <p className="m-0 text-xs text-muted-foreground">{t('suggested_models')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {providerPresetDefs.map((def) => {
                      const active = enabledModels.includes(def.value);
                      return (
                        <Button
                          key={def.value}
                          type="button"
                          size="sm"
                          variant={active ? 'default' : 'outline'}
                          aria-pressed={active}
                          onClick={() => {
                            if (active) {
                              removeEnabledModel(def.value);
                            } else {
                              addEnabledModel(def.value);
                              if (!preferredModel) setPreferredModel(def.value);
                            }
                          }}
                        >
                          {buildProviderModelLabel(t, def)}
                        </Button>
                      );
                    })}
                    {newestDefs.map((m) => {
                      const active = enabledModels.includes(m.id);
                      return (
                        <Button
                          key={m.id}
                          type="button"
                          size="sm"
                          variant={active ? 'default' : 'outline'}
                          aria-pressed={active}
                          onClick={() => {
                            if (active) {
                              removeEnabledModel(m.id);
                            } else {
                              addEnabledModel(m.id);
                              if (!preferredModel) setPreferredModel(m.id);
                            }
                          }}
                        >
                          {m.name} · {t('model_tag_new')}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              <div className="flex gap-2">
                <Input
                  value={customModelDraft}
                  onChange={(event) => setCustomModelDraft(event.target.value)}
                  placeholder={t('custom_model_id_placeholder')}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    commitCustomModel();
                  }}
                />
                <Button type="button" variant="outline" className="shrink-0" onClick={commitCustomModel}>
                  <Plus />
                  {t('add_model')}
                </Button>
              </div>
              <FieldDescription>{t('enabled_models_help')}</FieldDescription>
            </Field>

            {enabledModels.length > 0 ? (
              <Field>
                <FieldLabel htmlFor="provider-preferred-model">{t('preferred_model_label')}</FieldLabel>
                <NativeSelect
                  id="provider-preferred-model"
                  className="w-full"
                  value={preferredModel ?? ''}
                  onChange={(event) => setPreferredModel(event.target.value || undefined)}
                >
                  <NativeSelectOption value="">{t('preferred_model_placeholder')}</NativeSelectOption>
                  {preferredChoices.map((id) => (
                    <NativeSelectOption key={id} value={id}>{id}</NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldDescription>{t('preferred_model_help')}</FieldDescription>
              </Field>
            ) : null}
            {editingProvider === 'anthropic' ? (
              <Field>
                <FieldLabel htmlFor="provider-workspace">{t('anthropic_workspace_id')}</FieldLabel>
                <Input
                  id="provider-workspace"
                  placeholder="wrkspc_..."
                  autoComplete="off"
                  value={providerWorkspaceId}
                  onChange={(event) => setProviderWorkspaceId(event.target.value)}
                />
                <FieldDescription>{t('anthropic_workspace_id_help')}</FieldDescription>
              </Field>
            ) : null}

            <Separator />
            <div className="flex flex-wrap items-center justify-between gap-2">
              {editingProvider && providerApiKeys[editingProvider] ? (
                <ConfirmButton
                  variant="destructive"
                  disabled={clearingProvider}
                  confirmation={{
                    title: t('provider_clear_confirm_title'),
                    description: t('provider_clear_confirm_desc'),
                    okText: t('yes'),
                    cancelText: t('no'),
                    danger: true,
                  }}
                  onConfirm={() => void handleClearProviderKey()}
                >
                  {clearingProvider ? <Spinner /> : <Eraser />}
                  {t('clear_provider_config')}
                </ConfirmButton>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={closeProviderModal}>{t('cancel')}</Button>
                <Button type="submit" disabled={loading}>
                  {loading ? <Spinner /> : null}
                  {t('save_key')}
                </Button>
              </div>
            </div>
          </form>
          )}
        </DialogContent>
      </Dialog>
    </AicserUi>
  );
};
