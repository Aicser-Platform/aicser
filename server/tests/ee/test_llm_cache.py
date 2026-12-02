"""The AI gateway's caches (ai/services/llm_cache.py)."""

from src.modules.ai.services import llm_cache as C


def test_only_deterministic_calls_are_cached_and_per_organization():
    p = {"model": "deepseek/deepseek-v4", "messages": [{"role": "user", "content": "hi"}], "temperature": 0}
    a, b = C.cache_key(p, "org-a"), C.cache_key(p, "org-b")
    assert a and b and a != b  # never shared across tenants
    assert C.cache_key({**p, "temperature": 0.7}, "o") is None
    assert C.cache_key({k: v for k, v in p.items() if k != "temperature"}, "o") is None
    assert C.cache_key({**p, "stream": True}, "o") is None
    assert C.cache_key({**p, "n": 2}, "o") is None
    assert C.cache_key({**p, "messages": [{"role": "user", "content": "hello"}]}, "org-a") != a


def test_round_trip_reports_no_tokens(monkeypatch):
    store = {}

    class Cache:
        def get(self, k):
            return store.get(k)

        def set(self, k, v, ttl=None):
            store[k] = v

    monkeypatch.setattr(C, "_cache", lambda: Cache())
    from litellm import ModelResponse

    resp = ModelResponse(choices=[{"index": 0, "message": {"role": "assistant", "content": "Yes"}, "finish_reason": "stop"}],
                         usage={"prompt_tokens": 900, "completion_tokens": 3, "total_tokens": 903}, model="m")
    C.put("k", resp)
    hit = C.get("k")
    assert hit.choices[0].message.content == "Yes" and hit.usage.total_tokens == 0
    cut = ModelResponse(choices=[{"index": 0, "message": {"role": "assistant", "content": "Ye"}, "finish_reason": "length"}], model="m")
    C.put("k2", cut)
    assert C.get("k2") is None  # a cut-off answer isn't repeated


def test_claude_system_prompt_marked_for_prompt_caching():
    long = "x" * 5000
    p = {"model": "anthropic/claude-sonnet", "messages": [{"role": "system", "content": long}, {"role": "user", "content": "q"}]}
    out = C.mark_prompt_cache(p)
    assert out["messages"][0]["content"][0]["cache_control"] == {"type": "ephemeral"}
    assert C.mark_prompt_cache({**p, "model": "openai/gpt"}) == {**p, "model": "openai/gpt"}
    short = {**p, "messages": [{"role": "system", "content": "short"}]}
    assert C.mark_prompt_cache(short) == short
