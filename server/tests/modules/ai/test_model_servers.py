"""Model servers: how each is reached (headers, certificate, proxy), what its checks found, and how that shapes
every call (history fit, time limits) and the model menu (tags, Agent mode)."""

import json
from types import SimpleNamespace

import pytest

from src.modules.ai.services import model_servers as MS
from src.modules.ai.services.model_tags import tags_for
from src.modules.local_models.checks import Connection

BASE = "http://llm:8080/v1"
MODEL = "openai/gemma"


@pytest.fixture(autouse=True)
def _clean():
    MS.CONNECTIONS.clear()
    MS.PROFILES.clear()
    MS._clients.clear()
    yield
    MS.CONNECTIONS.clear()
    MS.PROFILES.clear()
    MS._clients.clear()


def _call(messages, **kw):
    return {"model": MODEL, "api_base": BASE, "messages": messages, **kw}


# ── Per call ─────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_call_to_an_unknown_server_is_unchanged():
    params = _call([{"role": "user", "content": "hi"}], timeout=60)
    assert MS.apply(dict(params)) == params
    assert MS.apply({"model": "gpt-x", "messages": []}) == {"model": "gpt-x", "messages": []}


def test_headers_are_added_and_the_callers_own_win():
    MS.register(BASE, Connection("http://llm:8080", headers={"X-Gateway": "g", "X-Team": "a"}))
    out = MS.apply(_call([{"role": "user", "content": "hi"}], extra_headers={"X-Team": "b"}))
    assert out["extra_headers"] == {"X-Gateway": "g", "X-Team": "b"}
    assert "client" not in out  # no certificate or proxy: the normal client


def test_a_proxy_gets_its_own_client_reused_until_the_connection_changes():
    MS.register(BASE, Connection("http://llm:8080", proxy="http://proxy:3128"))
    first = MS.apply(_call([{"role": "user", "content": "hi"}]))["client"]
    assert MS.apply(_call([{"role": "user", "content": "hi"}]))["client"] is first
    MS.register(BASE, Connection("http://llm:8080", proxy="http://other:3128"))
    assert MS.apply(_call([{"role": "user", "content": "hi"}]))["client"] is not first


def test_oldest_turns_are_left_out_to_fit_the_models_context():
    MS.register(BASE, None, MODEL, {"ok": True, "context": 1000})
    old = [{"role": "user", "content": "x" * 1500}, {"role": "assistant", "content": "y" * 1500}]
    newest = {"role": "user", "content": "the question"}
    out = MS.apply(_call([{"role": "system", "content": "be brief"}, *old, newest], max_tokens=4000))
    assert out["messages"] == [{"role": "system", "content": "be brief"}, newest]
    assert out["max_tokens"] == 256  # answer room: a quarter of the window, at least 256


def test_a_fitted_history_never_starts_on_a_tool_result():
    MS.register(BASE, None, MODEL, {"ok": True, "context": 1000})
    msgs = [{"role": "user", "content": "a" * 1500},
            {"role": "assistant", "content": "", "tool_calls": [{"id": "1"}]},
            {"role": "tool", "content": "b" * 300, "tool_call_id": "1"},
            {"role": "user", "content": "next"}]
    out = MS.apply(_call(msgs))
    assert out["messages"][0]["role"] == "user" and out["messages"][-1]["content"] == "next"


def test_a_request_that_cannot_fit_says_so_in_the_servers_words():
    MS.register(BASE, None, MODEL, {"ok": True, "context": 600})
    with pytest.raises(MS.ContextTooLong, match="exceeds the available context size"):
        MS.apply(_call([{"role": "user", "content": "z" * 5000}]))


def test_a_slow_model_gets_a_longer_time_limit_capped():
    MS.register(BASE, None, MODEL, {"ok": True, "tokens_per_s": 4})
    assert MS.apply(_call([{"role": "user", "content": "hi"}], timeout=60))["timeout"] == 600
    assert MS.apply(_call([{"role": "user", "content": "hi"}], timeout=300))["timeout"] == 900


# ── The model menu ──────────────────────────────────────────────────────────────────────────────────────────────

def test_check_results_become_menu_tags():
    extras = MS.config_extras({"ok": True, "speed": "slow", "context": 32768, "tools": False, "vision": True})
    assert extras == {"speed": "slow", "context_window": 32768, "supports_tools": False, "supports_vision": True}
    tags = tags_for({"is_local": True, **extras})
    assert {"private", "slow", "vision", "chat_only"} <= set(tags)
    assert "chat_only" not in tags_for({"is_local": True, **MS.config_extras({"ok": True, "tools": True})})
    assert MS.config_extras({"ok": False, "error": "refused"}) == {}  # a failed check claims nothing


def test_installation_entries_carry_their_checks():
    server = {"id": "abcdef12-0000", "name": "GPU box", "endpoint": "http://gpu:8000", "kind": "vllm",
              "models": ["Qwen/Qwen3-32B"], "profiles": {"Qwen/Qwen3-32B": {"ok": True, "tools": True, "context": 40960}},
              "headers": {"X-Key": "k"}}
    entries = MS.entries_for(server)
    (mid, entry), = entries.items()
    assert mid.startswith("runtime_") and entry["model"] == "openai/Qwen/Qwen3-32B"
    assert entry["api_base"] == "http://gpu:8000/v1" and entry["supports_tools"] is True
    assert entry["context_window"] == 40960
    assert MS.CONNECTIONS["http://gpu:8000/v1"].headers == {"X-Key": "k"}


# ── Saving a server ─────────────────────────────────────────────────────────────────────────────────────────────

PEM_ERROR = "certificate couldn't be read"


def _saved():
    return {"id": "s1", "name": "Box", "endpoint": "http://box:8080", "kind": "llamacpp", "api_key": "secret",
            "headers": {"X-Key": "hv"}, "ca_cert": "", "proxy": "http://u:pw@proxy:3128", "models": ["m"],
            "profiles": {"m": {"ok": True}}}


def test_blank_secrets_keep_what_was_saved():
    out = MS.clean_server({"id": "s1", "endpoint": "http://box:8080", "api_key": "", "headers": {"X-Key": ""},
                           "proxy": "http://u:••••@proxy:3128", "models": ["m"]}, _saved())
    assert out["api_key"] == "secret" and out["headers"] == {"X-Key": "hv"}
    assert out["proxy"] == "http://u:pw@proxy:3128"
    assert out["profiles"] == {"m": {"ok": True}}


def test_fields_not_sent_are_unchanged():
    out = MS.clean_server({"id": "s1", "endpoint": "http://box:8080", "models": ["m"]}, _saved())
    assert out["headers"] == {"X-Key": "hv"} and out["proxy"] == "http://u:pw@proxy:3128"


def test_a_new_address_is_checked_afresh_and_dropped_models_lose_results():
    assert MS.clean_server({"endpoint": "http://other:8080", "models": ["m"]}, _saved())["profiles"] == {}
    assert MS.clean_server({"endpoint": "http://box:8080", "models": ["n"]}, _saved())["profiles"] == {}


def test_bad_values_are_refused_with_a_message():
    with pytest.raises(ValueError, match="http"):
        MS.clean_server({"endpoint": "ftp://box"})
    with pytest.raises(ValueError, match=PEM_ERROR):
        MS.clean_server({"endpoint": "http://box", "ca_cert": "nonsense"})
    with pytest.raises(ValueError, match="proxy"):
        MS.clean_server({"endpoint": "http://box", "proxy": "proxy:3128"})
    with pytest.raises(ValueError):
        MS.clean_server({"endpoint": "http://box", "headers": {"X-A": "1\r\nHost: x"}})


def test_the_settings_page_never_sees_secrets():
    shown = MS.public_server(_saved())
    text = json.dumps(shown)
    assert "secret" not in text and "hv" not in text and "pw" not in text
    assert shown["has_api_key"] is True and shown["headers"] == {"X-Key": ""}
    assert shown["proxy"] == "http://u:••••@proxy:3128"


@pytest.mark.asyncio
async def test_servers_are_stored_encrypted(monkeypatch):
    from src.core.system_settings import repository as R

    stored = {}

    class Repo:
        async def set_setting(self, key, value, **kw):
            stored[key] = value

        async def get_setting(self, key):
            return SimpleNamespace(value=stored[key]) if key in stored else None

    monkeypatch.setattr(R, "SystemSettingRepository", Repo)
    await MS.save_servers([_saved()], "u1")
    raw = json.dumps(stored[MS.SETTING_KEY])
    assert "secret" not in raw and "hv" not in raw and "pw@" not in raw
    assert await MS.load_servers() == [_saved()]


def test_an_organizations_own_server_settings_never_send_secrets_back():
    from src.modules.user.router import _public_provider_store

    shown = _public_provider_store({"endpoint": "http://box:8080", "api_key": "sk-secret-123456",
                                    "headers_json": json.dumps({"X-Key": "hv"}), "ca_cert": "-----BEGIN CERT",
                                    "proxy": "http://u:pw@proxy:3128", "__enc_api_key": "x",
                                    "profiles": {"m": {"ok": True}}})
    text = json.dumps(shown)
    assert "sk-secret-123456" not in text and "hv" not in text and "BEGIN" not in text and ":pw@" not in text
    assert shown["headers"] == {"X-Key": ""} and shown["has_ca_cert"] is True
    assert "__enc_api_key" not in shown and shown["profiles"] == {"m": {"ok": True}}
