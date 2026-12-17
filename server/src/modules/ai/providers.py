"""Shared CE AI provider catalog + BYOK key helpers.

Extracted so both the CE AI router and the text-to-SQL service can use them
without importing each other. CE ships no managed AI; keys are bring-your-own.
"""

from __future__ import annotations

import json
import os
from typing import Any

from src.modules.data.utils.credentials import decrypt_credentials
from src.modules.user.user_setting_repository import UserSettingRepository

_settings_repo = UserSettingRepository()

PROVIDER_MODELS: dict[str, list[dict[str, Any]]] = {
    # Each provider's own ids, checked against its model page on 2026-12-11; the first is the default. Anything else
    # goes through the custom-model field, and today's newest models are suggested beside these (model_catalog.py).
    "openai": [
        {"id": "gpt-6-luna", "name": "GPT-6 Luna", "tier": "fast", "cost_per_1k_tokens": 0},
        {"id": "gpt-6.2-sol", "name": "GPT-6.2 Sol", "tier": "reasoning", "cost_per_1k_tokens": 0},
        {"id": "gpt-6.2-astra", "name": "GPT-6.2 Astra", "tier": "reasoning", "cost_per_1k_tokens": 0},
        {"id": "gpt-6.1-terra", "name": "GPT-6.1 Terra", "tier": "standard", "cost_per_1k_tokens": 0},
        {"id": "gpt-5.6-luna", "name": "GPT-5.6 Luna", "tier": "fast", "cost_per_1k_tokens": 0},
        {"id": "gpt-5.6-terra", "name": "GPT-5.6 Terra", "tier": "standard", "cost_per_1k_tokens": 0},
    ],
    "anthropic": [
        {"id": "claude-haiku-5-5", "name": "Claude Haiku 5.5", "tier": "fast", "cost_per_1k_tokens": 0},
        {"id": "claude-sonnet-5-5", "name": "Claude Sonnet 5.5", "tier": "standard", "cost_per_1k_tokens": 0},
        {"id": "claude-opus-5-5", "name": "Claude Opus 5.5", "tier": "reasoning", "cost_per_1k_tokens": 0},
        {"id": "claude-fable-5-2", "name": "Claude Fable 5.2", "tier": "reasoning", "cost_per_1k_tokens": 0},
    ],
    "google": [
        {"id": "gemini-3.8-flash", "name": "Gemini 3.8 Flash", "tier": "standard", "cost_per_1k_tokens": 0},
        {"id": "gemini-4-neon", "name": "Gemini 4 Neon", "tier": "standard", "cost_per_1k_tokens": 0},
        {"id": "gemini-4-hydrogen", "name": "Gemini 4 Hydrogen", "tier": "fast", "cost_per_1k_tokens": 0},
        {"id": "gemini-4-carbon", "name": "Gemini 4 Carbon", "tier": "reasoning", "cost_per_1k_tokens": 0},
        {"id": "gemini-3.5-flash-lite", "name": "Gemini 3.5 Flash Lite", "tier": "fast", "cost_per_1k_tokens": 0},
    ],
    "azure_openai": [
        {"id": "azure/gpt-6-luna", "name": "Azure GPT-6 Luna", "tier": "fast", "cost_per_1k_tokens": 0},
        {"id": "azure/gpt-6.1-terra", "name": "Azure GPT-6.1 Terra", "tier": "standard", "cost_per_1k_tokens": 0},
        {"id": "azure/gpt-6.2-sol", "name": "Azure GPT-6.2 Sol", "tier": "reasoning", "cost_per_1k_tokens": 0},
    ],
    "deepseek": [
        {"id": "deepseek-flash", "name": "DeepSeek Flash", "tier": "fast", "cost_per_1k_tokens": 0},
        {"id": "deepseek-v4-pro", "name": "DeepSeek V4 Pro", "tier": "standard", "cost_per_1k_tokens": 0},
    ],
    "openrouter": [
        {"id": "openai/gpt-6-luna", "name": "GPT-6 Luna (via OpenRouter)", "tier": "fast", "cost_per_1k_tokens": 0},
        {"id": "google/gemini-3.8-flash", "name": "Gemini 3.8 Flash (via OpenRouter)", "tier": "standard", "cost_per_1k_tokens": 0},
        {"id": "z-ai/glm-5.2", "name": "GLM 5.2 (via OpenRouter)", "tier": "reasoning", "cost_per_1k_tokens": 0},
    ],
    "ollama": [
        {"id": "ollama/llama3.1", "name": "Ollama Llama 3.1", "tier": "local", "cost_per_1k_tokens": 0, "is_local": True},
    ],
}

ENV_KEYS: dict[str, tuple[str, ...]] = {
    "openai": ("OPENAI_API_KEY",),
    "anthropic": ("ANTHROPIC_API_KEY",),
    "google": ("GOOGLE_API_KEY", "GEMINI_API_KEY"),
    "azure_openai": ("AZURE_OPENAI_API_KEY",),
    "deepseek": ("DEEPSEEK_API_KEY",),
    "openrouter": ("OPENROUTER_API_KEY",),
    "ollama": ("OLLAMA_BASE_URL", "OLLAMA_HOST", "AISER_PRIVATE_MODELS"),
}


def has_env_provider(provider: str) -> bool:
    return any(os.getenv(env_name) for env_name in ENV_KEYS.get(provider, ()))


def provider_for_model(model_id: str, keys: dict[str, dict[str, Any]] | None = None) -> str:
    """Best-effort provider resolution for a model id.

    OpenRouter model ids are arbitrary "vendor/model" slugs (e.g. "z-ai/glm-4.6")
    that can't be told apart from a native provider name by string shape alone —
    so when the caller has the user's saved BYOK configs handy, check those first:
    if some provider's saved `model` / `models` matches exactly, that's authoritative.
    """
    from src.modules.ai.provider_key_store import enabled_models_from_store

    model_id = (model_id or "").strip()
    if keys:
        for provider, cfg in keys.items():
            enabled = enabled_models_from_store(cfg)
            if model_id in enabled:
                return provider
            configured_model = (cfg.get("model") or "").strip()
            if configured_model == model_id:
                return provider
            if provider == "ollama" and configured_model:
                if configured_model.removeprefix("ollama/") == model_id.removeprefix("ollama/"):
                    return provider
            if provider == "ollama":
                bare = model_id.removeprefix("ollama/")
                if bare in {m.removeprefix("ollama/") for m in enabled}:
                    return provider

        ollama_cfg = keys.get("ollama") or {}
        if ollama_cfg.get("endpoint") and "/" not in model_id and ":" in model_id:
            return "ollama"

    if not model_id:
        return "openai"

    if "/" in model_id:
        prefix = model_id.split("/", 1)[0]
        if prefix == "azure":
            return "azure_openai"
        if prefix == "gemini":
            return "google"
        if prefix in PROVIDER_MODELS:
            return prefix
    for provider, models in PROVIDER_MODELS.items():
        if any(m.get("id") == model_id for m in models):
            return provider
    low = model_id.lower()
    if low.startswith("claude"):
        return "anthropic"
    if low.startswith("gemini"):
        return "google"
    if low.startswith("deepseek"):
        return "deepseek"
    if "/" not in model_id and ":" in model_id:
        return "ollama"
    # gpt-*, o1/o3-*, and anything unrecognized default to openai
    return "openai"


def litellm_model_string(provider: str, model_id: str) -> str:
    """Format a model id for litellm's provider-prefixed routing."""
    if provider == "ollama":
        return model_id if model_id.startswith("ollama/") else f"ollama/{model_id}"
    if provider == "openrouter":
        return model_id if model_id.startswith("openrouter/") else f"openrouter/{model_id}"
    if "/" in model_id:
        return model_id  # azure/…, ollama/…, gemini/… already routed
    if provider == "anthropic":
        return f"anthropic/{model_id}"
    if provider == "google":
        return f"gemini/{model_id}"
    if provider == "deepseek":
        return f"deepseek/{model_id}"
    return model_id  # openai bare ids


async def saved_provider_keys(user_id: str | None) -> dict[str, dict[str, Any]]:
    """Return decrypted BYOK provider configs keyed by provider name."""
    if not user_id:
        return {}
    all_settings = await _settings_repo.get_all_settings(user_id)
    providers: dict[str, dict[str, Any]] = {}
    for key, raw_value in all_settings.items():
        if not key.startswith("provider_key."):
            continue
        provider = key.split(".", 2)[1]
        try:
            data = json.loads(raw_value)
            if isinstance(data, dict):
                providers[provider] = decrypt_credentials(data)
        except Exception:
            continue
    return providers
