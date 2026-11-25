'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Bot, CircleAlert, CircleCheck, Cloud, Crown, FlaskConical, Home, Settings, Zap } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Combobox, type ComboboxOption } from '@/components/aicser-ui/combobox';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { getAiProviderLogo } from '@/config/aiProviders';
import { useTranslations } from 'next-intl';


export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  description?: string;
  category?: string;
  tier?: string;
  is_local?: boolean;
  available: boolean;
  cost_per_1k_tokens: number;
}

export interface ModelSelectorProps {
  /** Controlled value (model id) */
  value?: string | null;
  /** Called when the user selects a model */
  onModelChange?: (modelId: string) => void;
  /** Alias for onModelChange — used by InlineModeSelector */
  onChange?: (modelId: string) => void;
  showCostInfo?: boolean;
  compact?: boolean;
  defaultModel?: string;
  disabled?: boolean;
  className?: string;
  /** Override compact-mode sizing per caller — contexts vary widely (a
   *  Space.Compact bar next to an Input+Button reads very differently from a
   *  standalone toolbar row), so one shared default width doesn't fit every
   *  usage. Merges over (wins against) the default compact style. */
  style?: React.CSSProperties;
  /** Compact-mode dropdown popup width in px (default 260, via the shared
   *  .model-selector-dropdown CSS class). The trigger pill can be as narrow
   *  as ~56px in a tight toolbar — leaving the popup at a fixed 260px there
   *  reads as a mostly-empty box ballooning out from a tiny button. */
  dropdownWidth?: number;
  /** Persist selection to backend preference API */
  persist?: boolean;
  /** Alias for persist — used by settings page */
  persistPreference?: boolean;
  /** Increment to refetch models (e.g. after saving a provider API key in Settings) */
  reloadNonce?: number;
    /** Chat composer: pill shape + chevron (compact toolbar) */
    composerEmbed?: boolean;
}

// ─── Provider styles ──────────────────────────────────────────────────────────

const PROVIDER_COLORS: Record<string, string> = {
  azure: '#0078d4',
  openai: '#10a37f',
  google: '#4285f4',
  ollama: '#7c3aed',
  groq: '#f59e0b',
  anthropic: '#d97706',
  cohere: '#059669',
  deepseek: '#4d6bfe',
  openrouter: '#6467f2',
  auto: 'var(--ant-color-primary)',
};

const PROVIDER_ICONS: Record<string, React.ReactNode> = {
  azure: <Cloud />,
  openai: <Cloud />,
  google: <Cloud />,
  ollama: <Home />,
  groq: <Zap />,
  anthropic: <Bot />,
  cohere: <Bot />,
  deepseek: <Bot />,
  openrouter: <Cloud />,
  auto: <FlaskConical />,
};

function ProviderLogo({ provider, size = 18 }: { provider: string; size?: number }) {
  const logo = getAiProviderLogo(provider);
  if (logo) {
    return (
      <img
        src={logo}
        alt=""
        width={size}
        height={size}
        style={{ objectFit: 'contain', borderRadius: 4, flexShrink: 0 }}
      />
    );
  }
  return <>{PROVIDER_ICONS[provider] || <Bot style={{ width: size, height: size }} />}</>;
}

// Grouping keeps the dropdown scannable as more providers/BYOK models are added —
// a single flat list of 15-20 models is hard to scan without a cost/capability anchor.
type TierKey = 'fast' | 'standard' | 'reasoning' | 'local';
const TIER_ORDER: TierKey[] = ['fast', 'standard', 'reasoning', 'local'];

function tierKeyForModel(model: ModelInfo): TierKey {
  if (model.is_local) return 'local';
  if (model.tier === 'reasoning' || model.category === 'Premium') return 'reasoning';
  if (model.tier === 'fast' || model.category === 'Fast') return 'fast';
  return 'standard';
}

function groupModelsByTier(models: ModelInfo[]): Record<TierKey, ModelInfo[]> {
  const groups: Record<TierKey, ModelInfo[]> = { fast: [], standard: [], reasoning: [], local: [] };
  for (const model of models) {
    groups[tierKeyForModel(model)].push(model);
  }
  return groups;
}

const FALLBACK_DESC: Record<string, string> = {
  auto: 'Uses the best configured LLM for this workspace',
  azure_gpt41_mini:
    'Fast, cost-effective model for everyday analysis — great for SQL generation, summaries, and quick insights.',
  openai_gpt4o_mini: 'Reliable general-purpose model with good quality and low latency — ideal for daily use.',
  azure_reasoning: 'Premium reasoning model for complex multi-step analysis, deep synthesis, and nuanced insights.',
};

// Distinct from the mode selector's "Auto" pill (InlineModeSelector) which sits right next
// to this one in the composer — same bare "Auto" text on both was indistinguishable at a
// glance. This one is specifically about which LLM answers, so it says so.
const AUTO_MODEL: ModelInfo = {
  id: 'auto',
  name: 'Best available',
  provider: 'auto',
  cost_per_1k_tokens: 0,
  available: true,
  category: 'auto',
  description: 'Uses the best configured LLM for this workspace',
};

/** Composer toolbar: show friendly label; full id stays in tooltip (e.g. "Gemini (gemini-…)" → "Gemini"). */
export function shortComposerModelDisplayName(name: string): string {
    const trimmed = name.trim();
    const i = trimmed.indexOf('(');
    if (i > 0) return trimmed.slice(0, i).trim();
    return trimmed;
}

/**
 * Compact picker with a hover tip that never fights the open menu — tooltip
 * closes as soon as the combobox opens (Radix hover + click conflict).
 */
function CompactModelPicker({
  className,
  style,
  value,
  options,
  disabled,
  placeholder,
  ariaLabel,
  comboboxClassName,
  tooltip,
  onSelect,
  settingsHref,
  settingsLabel,
}: {
  className?: string;
  style?: React.CSSProperties;
  value: string;
  options: ComboboxOption[];
  disabled?: boolean;
  placeholder: string;
  ariaLabel: string;
  comboboxClassName?: string;
  tooltip: string;
  onSelect: (id: string) => void;
  settingsHref?: string;
  settingsLabel: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);

  return (
    <div className={className} style={style}>
      <Tooltip
        delayDuration={400}
        open={tipOpen && !menuOpen}
        onOpenChange={(next) => {
          if (menuOpen) {
            setTipOpen(false);
            return;
          }
          setTipOpen(next);
        }}
      >
        <TooltipTrigger asChild>
          <span>
            <Combobox
              value={value}
              onChange={onSelect}
              options={options}
              disabled={disabled}
              placeholder={placeholder}
              aria-label={ariaLabel}
              className={comboboxClassName}
              onOpenChange={(open) => {
                setMenuOpen(open);
                if (open) setTipOpen(false);
              }}
            />
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
      {settingsHref ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={settingsLabel}
          onClick={() => {
            window.location.href = settingsHref;
          }}
        >
          <Settings />
        </Button>
      ) : null}
    </div>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

const ModelSelector: React.FC<ModelSelectorProps> = ({
  value,
  onModelChange,
  onChange,
  showCostInfo = true,
  compact = false,
  defaultModel = 'auto',
  disabled = false,
  className = '',
  style,
  dropdownWidth,
  persist = false,
  persistPreference = false,
  reloadNonce = 0,
    composerEmbed = false,
}) => {
    const t = useTranslations('settings');
  const shouldPersist = persist || persistPreference;
  const handleChange = onModelChange ?? onChange;

    const [models, setModels] = useState<ModelInfo[]>([]);
    const [serverDefault, setServerDefault] = useState<string>('');
    const [selectedModel, setSelectedModel] = useState<string>(value || defaultModel || 'auto');
    const [loading, setLoading] = useState(() => !(compact && composerEmbed));
    const [modelStatus, setModelStatus] = useState<Record<string, { success?: boolean; available?: boolean }>>({});
    const valueRef = useRef(value);
    valueRef.current = value;

  // ── Normalize API response shape ─────────────────────────────────────────
  const normalizeModels = (data: any): { list: ModelInfo[]; def: string } => {
    let list: ModelInfo[] = [];
    let def = '';
    if (!data) return { list, def };

    if (Array.isArray(data.models)) {
      list = data.models;
      def = data.default_model || '';
    } else if (data.models && Array.isArray(data.models.models)) {
      // Legacy double-wrapped shape — kept as fallback
      list = data.models.models;
      def = data.models.default_model || data.default_model || '';
    } else if (Array.isArray(data)) {
      list = data;
    }
    return {
      list: list.map((m: any) => ({
        id: m?.id || 'unknown',
        name: m?.name || m?.id || 'Unknown Model',
        provider: m?.provider || 'openai',
        cost_per_1k_tokens: m?.cost_per_1k_tokens ?? 0,
        available: m?.available !== false,
        description: m?.description || FALLBACK_DESC[m?.id] || '',
        category: m?.category || 'standard',
        tier: m?.tier || 'fast',
        is_local: m?.is_local ?? false,
      })),
      def,
    };
  };

    // ── Load models from backend ──────────────────────────────────────────────
    const loadModels = useCallback(async () => {
        const hideLoadingUi = compact && composerEmbed;
        if (!hideLoadingUi) setLoading(true);
        try {
            const data = await fetchApi('ai/models');
            const { list, def } = normalizeModels(data);
            setModels(list);
            setServerDefault(def);

            // Determine initial selection: persisted backend > localStorage > (server default only outside composer embed) > defaultModel
            let initial = value || '';
            if (!initial && shouldPersist) {
                try {
                    const pref = await fetchApi('users/preferences/ai-model');
                    if (pref?.model_id) initial = pref.model_id;
                } catch { /* ignore */ }
            }
            if (!initial) {
                let lsModel = '';
                try {
                    const prefsStr = localStorage.getItem('userPreferences');
                    lsModel = (prefsStr && JSON.parse(prefsStr)?.aiModel) || '';
                } catch { /* ignore */ }
                if (composerEmbed) {
                    initial = lsModel || defaultModel || 'auto';
                } else {
                    initial = lsModel || def || defaultModel || 'auto';
                }
            }

            // Parent-controlled value wins after async (avoids overwriting pref with stale initial).
            const latest = valueRef.current;
            const fromParent =
                latest !== undefined && latest !== null && String(latest).length > 0 ? String(latest) : null;
            const nextId = fromParent ?? initial;
            setSelectedModel(nextId);
            if (!fromParent) handleChange?.(initial);

            // Only the model in use: checking every model on each visit called each provider
            // and held up the page.
            if (nextId && nextId !== 'auto') void testModelConnection(nextId);
        } catch (err: any) {
            const msg = err?.message || t('failed_load_ai_models');
            if (!composerEmbed) {
                message.error(msg.length > 80 ? `${msg.slice(0, 80)}…` : msg);
            }
        } finally {
            setLoading(false);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadModels();
  }, [reloadNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync controlled value changes
  useEffect(() => {
    if (value && value !== selectedModel) setSelectedModel(value);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Connection probe ──────────────────────────────────────────────────────
  const testModelConnection = async (modelId: string) => {
    try {
      const data = await fetchApi(`/ai/model-status?model_id=${modelId}`);
      setModelStatus((prev) => ({ ...prev, [modelId]: data }));
      setModels((prev) => prev.map((model) => (
        model.id === modelId ? { ...model, available: data?.available !== false && data?.success !== false } : model
      )));
    } catch {
      setModelStatus((prev) => ({ ...prev, [modelId]: { success: true } }));
    }
  };

  // ── Selection handler ─────────────────────────────────────────────────────
  const onSelect = async (modelId: string) => {
    // Strip labelInValue wrapper if Select returns an object
    const id = typeof modelId === 'object' ? (modelId as any).value : modelId;
    setSelectedModel(id);
    handleChange?.(id);
    if (id && id !== 'auto') void testModelConnection(id);

    // Persist to user preferences in localStorage
    try {
      const prefsStr = localStorage.getItem('userPreferences');
      const prefs = prefsStr ? JSON.parse(prefsStr) : {};
      prefs.aiModel = id;
      localStorage.setItem('userPreferences', JSON.stringify(prefs));
    } catch {
      /* ignore */
    }

    // Persist to backend if requested
    if (shouldPersist) {
      try {
        await fetchApi('users/preferences/ai-model', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model_id: id }),
        });
      } catch {
        /* non-critical */
      }
    }
  };

  // Hide the platform's bundled default models (GLM primary, Azure/OpenAI
  // fallbacks, DeepSeek, MiMo, ...) and show only "Best available" plus any
  // model the user has personally configured via BYOK in Settings > API Keys —
  // 'auto' still silently resolves to whichever platform default is configured
  // server-side, it's just not offered as an explicit pick here. BYOK model ids
  // always start with 'byok_' (see user_byok_models.py's BYOK_INTERNAL_ID /
  // byok_internal_id()).
  const visibleModels = useMemo(() => models.filter((m) => m.id.startsWith('byok_')), [models]);
  const allModels = useMemo(() => [AUTO_MODEL, ...visibleModels], [visibleModels]);
  const selectedData = allModels.find((m) => m.id === selectedModel);

    const modelOptions = useMemo<ComboboxOption[]>(() => {
        const groups = groupModelsByTier(visibleModels);
        const tierLabelKey: Record<TierKey, string> = {
            fast: 'tier_group_fast',
            standard: 'tier_group_standard',
            reasoning: 'tier_group_premium',
            local: 'tier_group_local',
        };
        const toOption = (model: ModelInfo, group?: string): ComboboxOption => ({
            value: model.id,
            label: model.name,
            description: model.description || (model.is_local ? t('local') : undefined),
            disabled: !model.available,
            icon: <ProviderLogo provider={model.provider} size={16} />,
            group,
            keywords: [model.provider, model.category, model.tier, model.id].filter(Boolean).join(' '),
        });
        return [
            toOption(AUTO_MODEL),
            ...TIER_ORDER.flatMap((tierKey) => groups[tierKey].map((model) => toOption(model, t(tierLabelKey[tierKey])))),
        ];
    }, [visibleModels, t]);

    // ── Compact mode (chat toolbar) ───────────────────────────────────────────
    if (compact) {
        if (loading && !composerEmbed) return <AicserUi><Spinner className="size-4" /></AicserUi>;
        // Nothing to choose: Aicser picks ("Best available"), and only a person's own models are ever listed.
        if (allModels.length <= 1 && (selectedModel === 'auto' || !selectedModel)) return null;
        const sd = selectedData ?? AUTO_MODEL;
        const toolbarName = composerEmbed ? shortComposerModelDisplayName(sd.name) : sd.name;
        return (
            <AicserUi>
            <CompactModelPicker
                className={`model-selector-compact inline-flex items-center gap-1${composerEmbed ? ' model-selector-composer-embed' : ''}${className ? ` ${className}` : ''}`}
                style={style}
                value={sd.id}
                options={modelOptions}
                disabled={disabled}
                placeholder={toolbarName || t('ai_model')}
                ariaLabel={t('ai_model')}
                comboboxClassName={dropdownWidth ? 'model-selector-narrow' : undefined}
                tooltip={
                  sd.id === 'auto'
                    ? t('model_auto_tooltip')
                    : composerEmbed
                      ? `${sd.name} · ${sd.provider}`
                      : `${sd.name} (${sd.provider})`
                }
                onSelect={(id) => void onSelect(id)}
                settingsHref={sd.id === 'auto' ? '/settings?tab=api-keys&subtab=providers' : undefined}
                settingsLabel={t('ai_model_settings')}
            />
            </AicserUi>
        );
    }

    // ── Full (settings) mode ──────────────────────────────────────────────────
    if (!loading && allModels.filter((m) => m.id === 'auto' || m.id.startsWith('byok_')).length <= 1) {
        // Nothing to choose: not shown in settings; as a form field it says what is used.
        return shouldPersist ? null : <AicserUi><span className="text-sm text-muted-foreground">{AUTO_MODEL.name}</span></AicserUi>;
    }
    // Deliberately no self-titled Card here: every real caller (Settings → API
    // Keys → Providers, EmbedAssistantModal's "Preferred Model" Form.Item)
    // already sits inside its own Card/Form.Item framing, so this used to
    // render as a bordered, titled card nested inside another one - visibly
    // inconsistent with the flat provider-list rows right above it in
    // ApiKeysTab, and a redundant second "title" stacked under the Form.Item
    // label in EmbedAssistantModal. The refresh affordance moves to a small
    // inline link next to the select instead of a Card corner slot.
    return (
        <AicserUi>
        <div className={className}>
            <div className="flex flex-col gap-3" style={{ width: '100%' }}>
                <div className="flex justify-end">
                    <Button variant="link" size="sm" disabled={loading} onClick={loadModels}>
                        {loading ? <Spinner /> : <Zap />}
                        {t('refresh')}
                    </Button>
                </div>
                <Combobox
                    value={selectedModel}
                    onChange={(id) => void onSelect(id)}
                    options={modelOptions}
                    disabled={disabled || loading}
                    placeholder={t('select_ai_model')}
                    aria-label={t('select_ai_model')}
                    className="w-full"
                />

                {selectedModel && selectedModel !== 'auto' && (
                    <div className="flex items-center gap-2">
                        <span className="text-sm text-muted-foreground">{t('status')}: </span>
                        <Badge variant={
                            modelStatus[selectedModel]?.available === false || modelStatus[selectedModel]?.success === false
                                ? 'destructive'
                                : 'default'
                        }>
                            {allModels.find(m => m.id === selectedModel)?.name || selectedModel}
                        </Badge>
                        {modelStatus[selectedModel]?.success
                            ? <CircleCheck className="size-3" style={{ color: '#52c41a' }} />
                            : modelStatus[selectedModel]?.success === false
                              ? <CircleAlert className="size-3" style={{ color: '#ff4d4f' }} />
                              : null}
                        {allModels.find(m => m.id === selectedModel)?.id === serverDefault ? <span title={t('platform_default')} className="inline-flex"><Crown className="size-3" style={{ color: '#f59e0b' }} aria-label={t('platform_default')} /></span> : null}
                    </div>
                )}

                {selectedModel?.startsWith('byok_') && modelStatus[selectedModel]?.available === false && (
                    <Alert variant="warning" title={t('api_key_model_invalid')}>
                        {t('update_key_model_under')}{' '}
                        <a href="/settings?tab=api-keys">Settings → API Keys → AI Provider Keys</a>.
                    </Alert>
                )}

                {visibleModels.some(m => !m.available) && (
                    <Alert variant="warning" title={t('some_models_unavailable')}>
                        {t('configure_api_keys_enable_models')}
                    </Alert>
                )}

                {models.length > 0 && models.some(m => m.is_local) && (
                    <p className="m-0 text-xs text-muted-foreground">
                        {t('local_models_available_hint')} <code>AISER_PRIVATE_MODELS</code> {t('or')} <code>OLLAMA_*</code> {t('env_vars_add_more')}.
                    </p>
                )}
            </div>
        </div>
        </AicserUi>
    );
};

// Named export so it can be used with dynamic import .then(m => m.ModelSelector)
export { ModelSelector };
export default ModelSelector;
