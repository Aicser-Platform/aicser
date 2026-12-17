"""Starter questions never queue on a model served from the person's own server."""
from types import SimpleNamespace

from src.modules.ai.router import _on_own_server


def test_own_server_models_are_recognised():
    svc = SimpleNamespace(available_models={
        "byok_ollama_qwen": {"is_local": True},
        "openrouter_deepseek_flash": {"api_key": "x"},
    })
    assert _on_own_server(svc, "byok_ollama_qwen")
    assert _on_own_server(svc, "runtime_aicser-llm-v1_0-e4b")
    assert _on_own_server(svc, "byok_relay_abcd1234_llama")
    assert not _on_own_server(svc, "openrouter_deepseek_flash")
    assert not _on_own_server(svc, None)
    assert not _on_own_server(SimpleNamespace(), "openai_gpt4o_mini")
