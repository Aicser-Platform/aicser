import React, { useState, useEffect, useMemo, useCallback, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { Bot, ChevronLeft, ChevronRight, Copy, Eraser, Eye, EyeOff, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { getAiProviderLogo } from '@/config/aiProviders';
import { fetchApi } from '@/utils/api';
import { getMcpUrl } from '@/utils/backendUrl';
import type { ApiKey } from '../types';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { asDynamicComponent } from '@/utils/asDynamicModule';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { ModelLibrary } from '@/components/settings/ModelLibrary';
import { notify } from '@/lib/ui/notify';
import type { TabComponentProps } from '../page';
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
import { Separator } from '@/components/aicser-ui/separator';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';

const ModelSelectorFallback = () => null;
const ModelSelector = dynamic(
  () =>
    import('@/components/ai/ModelSelector/ModelSelector').then((m) =>
      asDynamicComponent(m.ModelSelector ?? m.default, ModelSelectorFallback),
    ),
  { ssr: false },
);

/** Predefined model IDs per AI provider — aligned with LLM Stats & LiteLLM (latest). Default: gpt-5.6-terra. */
type ProviderModelDef = {
  value: string;
  labelKey: string;
  suffix?: 'default' | 'latest';
};

const OPENAI_AZURE_MODEL_DEFS: ProviderModelDef[] = [
  // GPT-5.6 (Sol/Terra/Luna) is the current flagship generation as of Jul 2026.
  { value: 'gpt-5.6-terra', labelKey: 'ai_model_gpt_5_6_terra', suffix: 'default' },
  { value: 'gpt-5.6-luna', labelKey: 'ai_model_gpt_5_6_luna' },
  { value: 'gpt-5.6-sol', labelKey: 'ai_model_gpt_5_6_sol' },
  { value: 'gpt-5.2', labelKey: 'ai_model_gpt_5_2' },
  { value: 'gpt-5.1', labelKey: 'ai_model_gpt_5_1' },
  { value: 'gpt-5', labelKey: 'ai_model_gpt_5' },
  { value: 'gpt-5-mini', labelKey: 'ai_model_gpt_5_mini' },
  { value: 'gpt-5-nano', labelKey: 'ai_model_gpt_5_nano' },
  // gpt-4.1-mini retires 2026-10-23; gpt-4o/gpt-4o-mini are legacy/at-risk (no firm
  // date) — kept selectable via the custom-model field rather than listed here.
  { value: 'gpt-4.1-mini', labelKey: 'ai_model_gpt_4_1_mini' },
  { value: 'gpt-4.1', labelKey: 'ai_model_gpt_4_1' },
  { value: 'gpt-4.1-nano', labelKey: 'ai_model_gpt_4_1_nano' },
  { value: 'o1-mini', labelKey: 'ai_model_o1_mini' },
  { value: 'gpt-5.1-codex-mini', labelKey: 'ai_model_gpt_5_1_codex_mini' },
];

const PROVIDER_MODEL_DEFS: Record<string, ProviderModelDef[]> = {
  openai: OPENAI_AZURE_MODEL_DEFS,
  azure_openai: OPENAI_AZURE_MODEL_DEFS,
  anthropic: [
    { value: 'claude-sonnet-5', labelKey: 'ai_model_claude_sonnet_5', suffix: 'default' },
    { value: 'claude-opus-4-8', labelKey: 'ai_model_claude_opus_4_8' },
    { value: 'claude-haiku-4-5-20251001', labelKey: 'ai_model_claude_haiku_4_5' },
    { value: 'claude-3-7-sonnet-20250219', labelKey: 'ai_model_claude_3_7_sonnet' },
    { value: 'claude-3-5-sonnet-20240620', labelKey: 'ai_model_claude_3_5_sonnet' },
    { value: 'claude-3-haiku-20240307', labelKey: 'ai_model_claude_3_haiku' },
  ],
  // gemini-2.0-flash was shut down 2026-06-01 and gemini-1.5-* is fully retired —
  // dropped rather than kept as broken presets. The 2.5 family is nominally alive
  // until Oct 2026 but has been intermittently 404ing since Jul 2026, so 3.x is
  // the default now. gemini-2.5-pro returns 404 "no longer available to new users"
  // (checked 2026-11-15), so it is no longer offered; use 3.1 Pro instead.
  google: [
    { value: 'gemini-3.6-flash', labelKey: 'ai_model_gemini_3_6_flash', suffix: 'default' },
    { value: 'gemini-3.5-flash-lite', labelKey: 'ai_model_gemini_3_5_flash_lite' },
    { value: 'gemini-3.1-pro-preview', labelKey: 'ai_model_gemini_3_1_pro_preview' },
    { value: 'gemini-3-flash-preview', labelKey: 'ai_model_gemini_3_flash_preview' },
    { value: 'gemini-2.5-flash', labelKey: 'ai_model_gemini_2_5_flash' },
  ],
  // DeepSeek retired the "deepseek-chat"/"deepseek-reasoner" aliases on 2026-07-24
  // in favor of explicit V4 model ids.
  deepseek: [
    { value: 'deepseek-v4-flash', labelKey: 'ai_model_deepseek_v4_flash', suffix: 'default' },
    { value: 'deepseek-v4-pro', labelKey: 'ai_model_deepseek_v4_pro' },
  ],
  // OpenRouter fronts hundreds of vendor/model slugs (e.g. "z-ai/glm-4.6") — no small
  // fixed list covers it, so these are the presets called out explicitly; anything
  // else goes through the custom-model field below.
  // qwen3.8-27b is the default pick here despite the "Flash" variant's name:
  // OpenRouter's own measured P50 numbers show 27B at 0.48s TTFT / 75 tok/s
  // vs Flash's 3.07s TTFT / 54 tok/s — faster despite not being the "Flash"
  // branded one. Muse Glimmer 30B is Meta Superintelligence Labs' first
  // open-weight release, distinct from the Llama family.
  openrouter: [
    { value: 'qwen/qwen3.8-27b', labelKey: 'ai_model_qwen3_8_27b', suffix: 'default' },
    { value: 'z-ai/glm-5.2', labelKey: 'ai_model_glm_5_2' },
    { value: 'qwen/qwen3.8-flash', labelKey: 'ai_model_qwen3_8_flash' },
    { value: 'qwen/qwen3.8-max', labelKey: 'ai_model_qwen3_8_max' },
    { value: 'meta/muse-glimmer-30b', labelKey: 'ai_model_muse_glimmer_30b' },
  ],
  // Suggested local tags only — never auto-enabled in chat until the user
  // adds them (or discovers them from a running Ollama). Tags must match
  // `ollama pull` / `ollama list` exactly.
  ollama: [
    { value: 'qwen3.8:27b', labelKey: 'ai_model_qwen3_8_27b' },
    { value: 'muse-glimmer:30b', labelKey: 'ai_model_muse_glimmer_30b' },
    { value: 'llama3.2:1b', labelKey: 'ai_model_llama3_2_1b' },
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
  const base = translate(def.labelKey);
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
};

const PROVIDER_CARD_ORDER = ['openai', 'anthropic', 'google', 'azure_openai', 'deepseek', 'openrouter', 'ollama'] as const;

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
export const ApiKeysTab: React.FC<TabComponentProps & { only?: 'providers' | 'platform' }> = ({ onSetAction, only }) => {
  const t = useTranslations('settings');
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
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [localTab, setLocalTab] = useState<'connection' | 'library'>('connection');
  const [discoverLoading, setDiscoverLoading] = useState(false);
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
    setDiscoveredModels([]);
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
    setDiscoveredModels([]);
    setProviderFieldErrors({});
    setShowProviderSecret(false);
    setLocalTab('connection');
    const existingKey = providerApiKeys[provider];
    const existingModels = modelsFromProviderKey(existingKey);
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

  const handleDiscoverOllama = async () => {
    const endpoint = providerEndpoint.trim();
    if (!endpoint) {
      message.warning(t('ollama_endpoint_required_discover'));
      return;
    }
    setDiscoverLoading(true);
    try {
      const qs = new URLSearchParams({ endpoint });
      const data = await fetchApi<{ models?: { id?: string; name?: string }[] }>(
        `users/ai-provider-keys/ollama/tags?${qs.toString()}`,
      );
      const ids = (data?.models ?? [])
        .map((m) => String(m.id || m.name || '').trim())
        .filter(Boolean);
      setDiscoveredModels(ids);
      if (!ids.length) {
        message.info(t('ollama_discover_empty'));
      } else {
        message.success(t('ollama_discover_found', { count: ids.length }));
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : t('ollama_discover_failed');
      message.error(msg);
    } finally {
      setDiscoverLoading(false);
    }
  };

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
    if (editingProvider !== 'ollama' && !providerApiKey) errors.api_key = t('api_key_enter_required');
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

  const providersPanel = (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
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
      <Separator className="my-2" />
      <ModelSelector
        persistPreference
        reloadNonce={aiModelsReloadNonce}
        onChange={() => message.success(t('model_preference_saved'))}
      />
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
                ? editingProviderDisplayName
                : t('configure_provider_api_key', { provider: editingProviderDisplayName })}
            </DialogTitle>
          </DialogHeader>
          {editingProvider === 'ollama' && isEnterpriseEdition() ? (
            <Tabs value={localTab} onValueChange={(v) => setLocalTab(v as 'connection' | 'library')}>
              <TabsList>
                <TabsTrigger value="connection">{t('local_tab_connection')}</TabsTrigger>
                <TabsTrigger value="library">{t('library_title')}</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
          {editingProvider === 'ollama' && localTab === 'library' ? (
            <ModelLibrary onInstalled={(id) => addEnabledModel(id)} />
          ) : (
          <form className="flex flex-col gap-4" onSubmit={(event) => void handleSaveProviderKey(event)}>
            {editingProvider !== 'ollama' ? (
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
            {editingProvider === 'azure_openai' || editingProvider === 'ollama' ? (
              <Field data-invalid={providerFieldErrors.endpoint ? true : undefined}>
                <FieldLabel htmlFor="provider-endpoint">{t('endpoint_url')}</FieldLabel>
                <div className="flex gap-2">
                  <Input
                    id="provider-endpoint"
                    type="url"
                    autoComplete="off"
                    placeholder={editingProvider === 'ollama' ? 'http://localhost:11434' : t('azure_endpoint_placeholder')}
                    value={providerEndpoint}
                    aria-invalid={providerFieldErrors.endpoint ? true : undefined}
                    onChange={(event) => {
                      setProviderEndpoint(event.target.value);
                      setProviderFieldErrors((errors) => ({ ...errors, endpoint: undefined }));
                    }}
                    className="min-w-0 flex-1"
                  />
                  {editingProvider === 'ollama' ? (
                    <Button type="button" variant="outline" disabled={discoverLoading} onClick={() => void handleDiscoverOllama()} className="shrink-0">
                      {discoverLoading ? <Spinner /> : <RefreshCw />}
                      {t('ollama_discover')}
                    </Button>
                  ) : null}
                </div>
                {editingProvider === 'ollama' ? <FieldDescription>{t('ollama_endpoint_help')}</FieldDescription> : null}
                <FieldError>{providerFieldErrors.endpoint}</FieldError>
              </Field>
            ) : null}

            <Field>
              <FieldLabel>
                {t('enabled_models_label')}
                {editingProvider === 'ollama' ? <span className="text-destructive">*</span> : null}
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
              {providerPresetDefs.length > 0 ? (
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
                  </div>
                </div>
              ) : null}
              {editingProvider === 'ollama' && discoveredModels.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <p className="m-0 text-xs text-muted-foreground">{t('ollama_discovered_models')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {discoveredModels.map((id) => {
                      const active = enabledModels.includes(id);
                      return (
                        <Button
                          key={id}
                          type="button"
                          size="sm"
                          variant={active ? 'default' : 'outline'}
                          aria-pressed={active}
                          onClick={() => {
                            if (active) removeEnabledModel(id);
                            else {
                              addEnabledModel(id);
                              if (!preferredModel) setPreferredModel(id);
                            }
                          }}
                        >
                          {id}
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
                  placeholder={editingProvider === 'ollama' ? t('custom_model_id_placeholder_ollama') : t('custom_model_id_placeholder')}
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
