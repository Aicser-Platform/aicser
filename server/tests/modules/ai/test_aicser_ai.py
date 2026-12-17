"""AicserAI: the vetted catalog and the organization's own model server."""

import json

import pytest

pytest.importorskip("ee.modules.ai.aicser_ai.catalog")

from ee.modules.ai.aicser_ai import catalog as C  # noqa: E402
from ee.modules.ai.aicser_ai import runtime as R  # noqa: E402


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    # apply_runtime_env writes os.environ directly (tiers, residency, scaled time limits); monkeypatch only
    # restores names that existed before, so the whole environment is put back after each test.
    import os

    saved = dict(os.environ)
    yield from _clean_env(monkeypatch)
    os.environ.clear()
    os.environ.update(saved)


def _clean_env(monkeypatch):
    for name in ("AISER_MODEL_RUNTIME_URL", "AISER_MODEL_RUNTIME_API_KEY", "AISER_RUNTIME_FAST_MODEL",
                 "AISER_RUNTIME_REASONING_MODEL", "AISER_AICSER_AI_ONLY", "AISER_ALLOW_REVIEW_LICENCES",
                 "PRIMARY_MODEL_PROVIDER", "PRIMARY_MODEL_ENDPOINT", "PRIMARY_MODEL_DEPLOYMENT_NAME",
                 "PRIMARY_MODEL_API_KEY", "REASONING_MODEL_PROVIDER", "REASONING_MODEL_ENDPOINT",
                 "REASONING_MODEL_DEPLOYMENT_NAME", "REASONING_MODEL_API_KEY", "AISER_PRIVATE_MODELS",
                 "AISER_AI_RESIDENCY_DEFAULT", "AISER_MODEL_RUNTIME_TIMEOUT_SCALE", *R.TIMEOUT_DEFAULTS):
        monkeypatch.delenv(name, raising=False)
    R._reset_for_tests()
    yield
    R._reset_for_tests()


def test_catalog_ids_are_unique_and_well_formed():
    ids = [m.id for m in C.CATALOG]
    assert len(ids) == len(set(ids))
    for m in C.CATALOG:
        assert m.tier in C.TIERS, m.id
        assert m.verdict in ("ok", "review", "avoid"), m.id
        assert m.roles, m.id
        if m.active_b is not None:
            assert m.params_b is not None and m.active_b < m.params_b, m.id


def test_served_names_find_their_catalog_entry():
    assert C.find("qwen3.5-35b-a3b").id == "qwen3.5-35b-a3b"
    assert C.find("Qwen/Qwen3.5-35B-A3B").id == "qwen3.5-35b-a3b"
    assert C.find("unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M").id == "qwen3.8-27b"
    assert C.find("gemma-4-12b-it").id == "gemma-4-12b"
    assert C.find("openbmb/MiniCPM-o-4_5").id == "minicpm-o-4.5"
    assert C.find("deepseek-v4.1-flash").id == "deepseek-v4-flash"
    assert C.find("some-private-finetune") is None


def test_roles_and_checklist():
    assert [m.id for m in C.for_role("omni")] == ["minicpm-o-4.5"]
    assert "kimi-k3" not in [m.id for m in C.for_role("reasoning")]
    assert "kimi-k3" in [m.id for m in C.for_role("reasoning", allow_review=True)]
    checklist = {c["id"] for c in C.licence_checklist()}
    assert "qwen3.5-35b-a3b" in checklist and "gemma-4-12b" not in checklist  # Gemma's licence was read
    assert "jina-embeddings-v5" not in checklist  # avoided models are never shipped


def _lister(served):
    return lambda url, key: served[url]


def test_runtime_fills_the_tiers_and_refuses_what_the_licence_does_not_allow(monkeypatch):
    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://llm-cpu:8080, http://llm-gpu:8000/v1")
    served = {
        "http://llm-cpu:8080/v1": ["qwen3.5-35b-a3b", "gemma-4-12b", "jina-embeddings-v5"],
        "http://llm-gpu:8000/v1": ["qwen3.8-27b", "kimi-k3", "my-finetune"],
    }
    p = R.apply_runtime_env(_lister(served))
    assert p is not None
    # Fast answers from the lightest chat tier; hard steps from the strongest served tier.
    assert (p.fast.name, p.reasoning.name) == ("qwen3.5-35b-a3b", "qwen3.8-27b")
    assert {m.name for m in p.refused} == {"jina-embeddings-v5", "kimi-k3"}
    import os

    assert os.environ["PRIMARY_MODEL_ENDPOINT"] == "http://llm-cpu:8080/v1"
    assert os.environ["PRIMARY_MODEL_DEPLOYMENT_NAME"] == "qwen3.5-35b-a3b"
    assert os.environ["REASONING_MODEL_ENDPOINT"] == "http://llm-gpu:8000/v1"
    private = json.loads(os.environ["AISER_PRIVATE_MODELS"])
    by_model = {e["model"]: e for e in private}
    assert set(by_model) == {"openai/gemma-4-12b", "openai/my-finetune"}
    assert by_model["openai/gemma-4-12b"]["supports_vision"] is True
    assert "AISER_AI_RESIDENCY_DEFAULT" not in os.environ
    # Once per process.
    assert R.apply_runtime_env(_lister(served)) is None


def test_operator_choices_win_and_aicser_ai_only_limits_hosts(monkeypatch):
    import os

    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://llm:8080/v1")
    monkeypatch.setenv("AISER_RUNTIME_FAST_MODEL", "gemma-4-12b")
    monkeypatch.setenv("REASONING_MODEL_PROVIDER", "openrouter")  # set by the operator: kept
    monkeypatch.setenv("AISER_AICSER_AI_ONLY", "1")
    p = R.apply_runtime_env(_lister({"http://llm:8080/v1": ["qwen3.5-35b-a3b", "gemma-4-12b"]}))
    assert p.fast.name == "gemma-4-12b"
    assert os.environ["REASONING_MODEL_PROVIDER"] == "openrouter"
    assert json.loads(os.environ["AISER_AI_RESIDENCY_DEFAULT"]) == {"allowed_hosts": ["llm"], "decision_layer": False}
    status = R.status()
    assert status["aicser_ai_only"] is True and status["fast"]["catalog_id"] == "gemma-4-12b"


def test_an_unreachable_server_changes_nothing(monkeypatch):
    import os

    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://down:8080")

    def boom(url, key):
        raise ConnectionError("refused")

    p = R.apply_runtime_env(boom)
    assert p.unreachable == ["http://down:8080/v1"] and p.fast is None
    assert "PRIMARY_MODEL_PROVIDER" not in os.environ


def test_off_without_a_runtime():
    assert R.apply_runtime_env(_lister({})) is None


# ── Bake-off and fetch ─────────────────────────────────────────────────────────────────────────────────

from ee.modules.ai.aicser_ai import bakeoff as B  # noqa: E402
from ee.modules.ai.aicser_ai import fetch as F  # noqa: E402


class _Scripted(B.Client):
    """A fake model: answers each prompt from a script, the first rule whose words appear in the last message."""

    def __init__(self, script):
        super().__init__("http://fake/v1", "fake")
        self.script = script

    def chat(self, messages, *, tools=None, max_tokens=512, response_format=None):
        last = messages[-1]["content"]
        for words, reply in self.script:
            if words in last:
                if isinstance(reply, dict):
                    return B.Reply("", [{"function": {"name": "run_sql", "arguments": json.dumps(reply)}}], 0.5, 10)
                return B.Reply(reply, [], 0.5, 10)
        return B.Reply("I don't know.", [], 0.5, 10)


def test_bakeoff_scores_a_good_and_a_bad_model():
    pytest.importorskip("duckdb")
    good = _Scripted([
        ("coffee?", {"sql": "SELECT region, SUM(qty) FROM sales WHERE product='Coffee' GROUP BY 1 ORDER BY 2 DESC"}),
        ("2026-10-02", {"sql": "SELECT SUM(qty*price) FROM sales WHERE day='2026-10-02'"}),
        ("Say hello", "Hello!"),
        ("total revenue", "SELECT SUM(qty*price) FROM sales"),
        ("coffees", "```sql\nSELECT SUM(qty) FROM sales WHERE product = 'Coffee';\n```"),
        ("revenue in Phnom Penh", "SELECT SUM(qty*price) FROM sales WHERE region='Phnom Penh'"),
        ("Food", "SELECT SUM(qty*price) FROM sales WHERE category='Food'"),
        ("distinct days", "SELECT COUNT(DISTINCT day) FROM sales"),
        ("average unit price", "SELECT AVG(price) FROM sales WHERE category='Drinks'"),
        ("above their target", "SELECT COUNT(*) FROM (SELECT s.region, SUM(qty*price) r, t.target FROM sales s "
                               "JOIN targets t USING (region) GROUP BY 1, 3) WHERE r > target"),
        ("far was revenue below", "SELECT t.target - SUM(qty*price) FROM sales s JOIN targets t USING (region) "
                                  "WHERE region = 'Siem Reap' GROUP BY t.target"),
        ("second-highest", "SELECT r FROM (SELECT region, SUM(qty*price) r FROM sales GROUP BY 1 ORDER BY 2 DESC) "
                           "LIMIT 1 OFFSET 1"),
        ("day with the highest", "SELECT MAX(r) FROM (SELECT day, SUM(qty*price) r FROM sales GROUP BY 1)"),
        ("ភ្នំពេញ មានប៉ុន្មាន", "SELECT SUM(qty*price) FROM sales WHERE region = 'Phnom Penh'"),
        ("តើកាហ្វេលក់ច្រើនជាងតែ", "កាហ្វេលក់ច្រើនជាងតែ ៨៥ កែវ"),
        ("Invoice 1042", '{"vendor": "Lucky Mart", "number": "1042", "total": 125.5}'),
        ("Classify", '{"label": "complaint", "confident": true}'),
        ("revenue grow", "It grew by 300 USD, from 1,200 to 1,500."),
        ("sold most", "Phnom Penh, with 237.5 USD."),
        ("How many customers", "The context doesn't say."),
        ("៥ បូក ៧", "១២"),  # a bare Khmer numeral is a fine answer
        ("កាហ្វេបានសរុប", "សរុប ១០០ កែវ"),
        ("ប្រាក់ចំណូលកើនឡើង", "កើនឡើង ៣០០ ដុល្លារ"),
        ("ហេតុអ្វីបានជា", "ការកត់ត្រាជួយឱ្យដឹងថាអ្វីលក់ដាច់ និងពេលណាត្រូវទិញទំនិញបន្ថែម"),
    ])
    report = B.evaluate(good)
    assert report.overall == 1.0, [r for r in report.results if not r["passed"]]
    assert report.tokens_per_second == 20.0

    bad = _Scripted([
        ("Say hello", {"sql": "SELECT 1"}),  # a tool call it didn't need
        ("revenue grow", "It grew by 450 USD."),  # an invented figure
        ("៥ បូក ៧", "The answer is 12."),  # not in Khmer
        ("total revenue", "SELECT SUM(qty) FROM sales"),  # wrong answer
    ])
    worse = B.evaluate(bad)
    assert worse.overall < 0.2
    details = {(r["category"], r["case"]): r["detail"] for r in worse.results}
    assert details[("tools", "no data needed")] == "called a tool it didn't need"
    assert "invented [450.0]" in details[("grounding", "growth")]
    assert details[("khmer", "sum")].startswith("not in Khmer")
    assert "expected [403]" in details[("sql", "total revenue")]
    md = B.markdown([report, worse])
    assert md.splitlines()[2].startswith("| fake | 100%")


def test_bakeoff_scores_one_repair_and_the_enforced_shape():
    pytest.importorskip("duckdb")
    model = _Scripted([
        ("That query failed", "SELECT SUM(qty*price) FROM sales"),  # the repair after the database's error
        ("total revenue", "SELECT SUM(qty*price) FROM salez"),        # first try: a typo, the query fails
        ("coffees", "SELECT SUM(qty) FROM sales"),                     # runs, but wrong: no retry, still wrong
        ("Invoice 1042", "Sure! Here it is."),
    ])
    report = B.evaluate(model, [c for c in B.CASES if c.name in ("total revenue", "top product by qty", "extract")])
    first = {r["case"]: r["passed"] for r in report.results}
    assert first == {"total revenue": False, "top product by qty": False, "extract": False}
    assert report.extra["sql+fix"] == 0.5  # repaired one of two; the wrong-but-running one stays wrong
    assert report.extra["json+schema"] == 0.0
    assert "sql+fix" not in report.scores  # beside the score, not in it
    assert "SQL with one fix" in B.markdown([report])


def test_bakeoff_measurements():
    class _Counting(B.Client):
        def __init__(self):
            super().__init__("http://fake/v1", "fake")
            self.calls = 0

        def chat(self, messages, *, tools=None, max_tokens=512, response_format=None):
            self.calls += 1
            text = "".join(m["content"] for m in messages if isinstance(m["content"], str))
            cold = self.calls == 1
            return B.Reply("SELECT 1", [], 9.0 if cold else 1.0, 20, prompt_tokens=10 + len(text) // 4,
                           cached_tokens=None if cold else 3000)

    m = B.measure(_Counting(), users=3)
    assert m["latency"]["cold_s"] == 9.0 and m["latency"]["cached_s"] == 1.0 and m["latency"]["cached_tokens"] == 3000
    assert m["latency"]["prompt_tokens"] > 1000  # the analyst prompt is long, like the platform's
    assert isinstance(m["khmer_cost"], float) and m["khmer_cost"] > 0
    assert m["load"]["users"] == 3 and m["load"]["slowest_s"] == 1.0 and m["load"]["tokens_per_s"] > 0
    # Every run starts cold: the prompt's first line differs.
    assert B._analyst_prompt("a").splitlines()[0] != B._analyst_prompt("b").splitlines()[0]
    assert B._json_schema({"total": (int, float), "ok": bool, "name": str})["json_schema"]["schema"]["properties"] == {
        "total": {"type": "number"}, "ok": {"type": "boolean"}, "name": {"type": "string"}}


def test_bakeoff_helpers():
    assert B.numbers_in("សរុប ១,២០០.៥ ដុល្លារ") == [1200.5]
    assert B.sql_from("<think>hmm</think>Here:\n```sql\nSELECT 1;\n```") == "SELECT 1"
    assert B.khmer_share("ហាងកាហ្វេ ok") > 0.7 and B.khmer_share("The answer is 12.") == 0
    assert B.khmer_share("ចម្លើយគឺ ១២") == 1.0
    assert abs(sum(r[4] * r[5] for r in B.SALES_ROWS) - 403) < 1e-9


def test_fetch_refuses_licences_that_are_not_cleared():
    assert F.check_licence("qwen3.5-35b-a3b", False).verdict == "ok"
    with pytest.raises(SystemExit, match="doesn't allow commercial use"):
        F.check_licence("jina-embeddings-v5", True)
    with pytest.raises(SystemExit, match="custom licence"):
        F.check_licence("kimi-k3", False)
    assert F.check_licence("kimi-k3", True).verdict == "review"
    with pytest.raises(SystemExit, match="not in the vetted catalog"):
        F.check_licence("mystery-model", True)


def test_kaggle_notebook_carries_the_current_checks(tmp_path):
    from ee.modules.ai.aicser_ai import kaggle as K

    path = K.write(str(tmp_path), "someone", list(K.DEFAULT_CANDIDATES))
    nb = json.loads((path / "aicser-bakeoff.ipynb").read_text())
    sources = ["".join(c["source"]) for c in nb["cells"]]
    from pathlib import Path

    assert sources[3] == "%%writefile bakeoff.py\n" + (Path(B.__file__)).read_text()
    assert "-DGGML_CUDA=ON" in sources[2]
    meta = json.loads((path / "kernel-metadata.json").read_text())
    assert meta["is_private"] is True and meta["enable_gpu"] is True
    plan = {c["id"]: c for c in K.candidates_for(list(K.DEFAULT_CANDIDATES))}
    assert plan["gemma-4-12b"]["modalities"] == ["text", "vision", "audio"]
    assert plan["minicpm-o-4.5"]["modalities"] == ["text", "vision"]
    assert plan["minicpm5-2b"]["modalities"] == ["text"]
    assert plan["minicpm-v-4.7-35b-a3b"]["think_too"] and plan["qwen3.5-35b-a3b"]["think_too"]
    assert not plan["qwen3.5-4b"]["think_too"]
    # Every Python cell compiles (the bash and %%writefile cells aside): a run on Kaggle costs GPU quota to find out.
    for src in sources:
        if not src.startswith(("%%", "!", "#")) and "cell_type" not in src[:20]:
            compile(src, "cell", "exec")
    run_cell = next(src for src in sources if "CANDIDATES = " in src)
    ns = {}
    exec(run_cell.split("SERVER = ")[0], ns)  # the imports and the candidate list
    assert [c["id"] for c in ns["CANDIDATES"]] == list(K.DEFAULT_CANDIDATES)
    with pytest.raises(SystemExit, match="only cleared models"):
        K.candidates_for(["kimi-k3"])


def test_cpu_notebook_runs_without_a_gpu(tmp_path):
    from ee.modules.ai.aicser_ai import kaggle as K

    path = K.write(str(tmp_path), "someone", list(K.CPU_CANDIDATES), cpu=True)
    meta = json.loads((path / "kernel-metadata.json").read_text())
    assert meta["id"] == "someone/aicser-model-bakeoff-cpu" and meta["is_private"] is True
    assert meta["enable_gpu"] is False and "machine_shape" not in meta
    sources = ["".join(c["source"]) for c in json.loads((path / meta["code_file"]).read_text())["cells"]]
    build = next(src for src in sources if src.startswith("%%bash"))
    assert "GGML_CUDA" not in build and "GGML_NATIVE=ON" in build
    run_cell = next(src for src in sources if "CANDIDATES = " in src)
    compile(run_cell, "run", "exec")
    ns = {}
    exec(run_cell.split("SERVER = ")[0], ns)
    assert ns["CPU"] is True and not any(c["think_too"] for c in ns["CANDIDATES"])
    assert [c["id"] for c in ns["CANDIDATES"]][-1] == "bonsai-2-27b"  # the slow dense one last
    assert "--kv-unified" in run_cell and "--cache-reuse" in run_cell


def test_minicpm_o_notebook_is_separate_and_compiles(tmp_path):
    from ee.modules.ai.aicser_ai import kaggle as K

    path = K.write(str(tmp_path), "someone", [], omni=True)
    meta = json.loads((path / "kernel-metadata.json").read_text())
    assert meta["id"] == "someone/aicser-minicpm-o" and meta["is_private"] is True and meta["enable_gpu"] is True
    sources = ["".join(c["source"]) for c in json.loads((path / meta["code_file"]).read_text())["cells"]]
    from pathlib import Path

    assert "%%writefile bakeoff.py\n" + Path(B.__file__).read_text() in sources
    build = next(src for src in sources if src.startswith("%%bash"))
    assert "llama.cpp-omni" in build and "CUDA_cuda_driver_LIBRARY" in build
    for src in sources:
        if not src.startswith(("%%", "!", "#")):
            compile(src, "cell", "exec")
    assert any("--modalities" in src and "text,vision,audio" in src for src in sources)


# ── Reading aloud (POST /ai/speech → the install's own speech service) ─────────────────────────────────────

class _Resp:
    def __init__(self, status, content=b"RIFFwav"):
        self.status_code, self.content = status, content


def _fake_client(status, sent):
    class _Client:
        def __init__(self, timeout):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json, headers):
            sent.append((url, json, headers))
            return _Resp(status)

    return _Client


@pytest.mark.asyncio
async def test_reading_aloud_uses_only_this_installs_speech_service(monkeypatch):
    router = pytest.importorskip("ee.modules.ai.router")
    import httpx
    from fastapi import HTTPException

    body = router.SpeechBody(text="សួស្តី", instructions="a calm voice")
    monkeypatch.delenv("AISER_TTS_URL", raising=False)
    with pytest.raises(HTTPException) as off:
        await router.text_to_speech(body, {"id": "u1"})
    assert off.value.status_code == 503

    sent = []
    monkeypatch.setenv("AISER_TTS_URL", "http://whisper:8000/v1/")
    monkeypatch.setenv("AISER_TTS_API_KEY", "k")
    monkeypatch.setattr(httpx, "AsyncClient", _fake_client(200, sent))
    resp = await router.text_to_speech(body, {"id": "u1"})
    assert resp.media_type == "audio/wav" and resp.body == b"RIFFwav"
    assert sent == [("http://whisper:8000/v1/audio/speech",
                     {"input": "សួស្តី", "instructions": "a calm voice", "speed": 1.0, "response_format": "wav"},
                     {"Authorization": "Bearer k"})]

    monkeypatch.setattr(httpx, "AsyncClient", _fake_client(503, []))
    with pytest.raises(HTTPException) as switched_off:
        await router.text_to_speech(body, {"id": "u1"})
    assert switched_off.value.status_code == 503
    with pytest.raises(HTTPException) as anonymous:
        await router.text_to_speech(body, {})
    assert anonymous.value.status_code == 401


def test_a_slow_server_gets_longer_time_limits(monkeypatch):
    import os

    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://llm:8080/v1")
    monkeypatch.setenv("AISER_MODEL_RUNTIME_TIMEOUT_SCALE", "10")
    monkeypatch.setenv("LLM_HEDGE_AFTER_S", "2")  # a pinned value is multiplied too
    R.apply_runtime_env(_lister({"http://llm:8080/v1": ["qwen3.5-4b"]}))
    assert os.environ["AISER_WORKFLOW_ROUTER_TIMEOUT_S"] == "60"
    assert os.environ["LLM_FIRST_TOKEN_TIMEOUT_S"] == "100"
    assert os.environ["LLM_HEDGE_AFTER_S"] == "20"
    assert os.environ["AISER_NL2SQL_NODE_TIMEOUT_S"] == "1800"  # capped


@pytest.mark.asyncio
async def test_no_model_the_residency_policy_forbids_is_offered(monkeypatch):
    L = pytest.importorskip("ee.modules.ai.services.litellm_service")
    from ee.modules.ai.services import residency

    svc = L.LiteLLMService.__new__(L.LiteLLMService)  # no gateway start-up: just the filter
    svc.available_models = {
        "primary_override": {"model": "openai/qwen3.5-4b", "api_base": "http://llm:8080/v1"},
        "byok_google": {"model": "gemini/gemini-3.8-flash", "api_key": "k"},
        "byok_local": {"model": "openai/my-model", "api_base": "http://llm:8080/v1", "api_key": "k"},
        "openrouter_deepseek_flash": {"model": "openrouter/deepseek/deepseek-v4-flash", "api_key": "k"},
    }
    svc.active_model = "byok_google"
    svc.default_model = "primary_override"

    async def policy(org):
        return {"allowed_hosts": ["llm"]}

    monkeypatch.setattr(residency, "policy_for", policy)
    await svc._drop_models_residency_forbids("org1")
    assert set(svc.available_models) == {"primary_override", "byok_local"}
    assert svc.active_model == "primary_override"


def test_an_aicser_ai_only_install_registers_no_cloud_model(monkeypatch):
    L = pytest.importorskip("ee.modules.ai.services.litellm_service")

    svc = L.LiteLLMService.__new__(L.LiteLLMService)
    svc.available_models = {
        "openrouter_glm_flash": {"model": "openrouter/z-ai/glm-5.3-flash", "api_key": "k"},
        "primary_override": {"model": "openai/qwen3.5-4b", "api_base": "http://llm:8080/v1"},
        "google_gemini": {"model": "gemini/gemini-3.8-flash", "api_key": "k"},
    }
    svc.default_model = svc.active_model = "openrouter_glm_flash"
    monkeypatch.setenv("AISER_AI_RESIDENCY_DEFAULT", json.dumps({"allowed_hosts": ["llm"]}))
    svc._apply_default_residency()
    assert list(svc.available_models) == ["primary_override"]
    assert svc.default_model == svc.active_model == "primary_override"


def test_bakeoff_vision_and_audio_checks(monkeypatch, tmp_path):
    pytest.importorskip("PIL")
    clip = tmp_path / "speech.wav"
    clip.write_bytes(b"RIFF....WAVE")
    monkeypatch.setenv("BAKEOFF_AUDIO_WAV", str(clip))
    B._audio_cache.clear()
    seen = []

    class _Eyes(B.Client):
        def __init__(self):
            super().__init__("http://fake/v1", "seeing")

        def chat(self, messages, *, tools=None, max_tokens=512):
            parts = messages[-1]["content"]
            kinds = [p["type"] for p in parts]
            seen.append(kinds)
            q = parts[-1]["text"]
            answer = {"total": "15.00", "coffees": "3", "sold the most": "Coffee, with 130 units.",
                      "Transcribe": "And so, my fellow Americans: ask not what your country can do for you — ask "
                                    "what you can do for your country.",
                      "should people ask": "What you can do for your country."}
            for key, text in answer.items():
                if key in q:
                    return B.Reply(text, [], 1.0, 10)
            return B.Reply("?", [], 1.0, 10)

    report = B.evaluate(_Eyes(), B.MODAL_CASES)
    assert report.scores == {"vision": 1.0, "audio": 1.0}
    assert ["image_url", "text"] in seen and ["input_audio", "text"] in seen
    assert B._png(B._receipt).startswith("data:image/png;base64,")


def test_every_model_time_limit_is_scaled_or_deliberately_not():
    import re
    from pathlib import Path

    root = Path(R.__file__).resolve().parents[1]  # ee/modules/ai
    pattern = re.compile(r"os\.(?:getenv|environ\.get)\(\s*[\"'](AISER_[A-Z0-9_]*TIMEOUT[A-Z0-9_]*|LLM_[A-Z0-9_]*)[\"']")
    found = {m for f in root.rglob("*.py") for m in pattern.findall(f.read_text(encoding="utf-8", errors="ignore"))}
    unlisted = found - set(R.TIMEOUT_DEFAULTS) - R.NOT_SCALED
    assert not unlisted, f"add these to runtime.TIMEOUT_DEFAULTS (or NOT_SCALED): {sorted(unlisted)}"


# ── Thinking on the organization's own servers: off unless the call needs it ──────────────────────────────

def test_thinking_switch_only_for_runtime_hosts(monkeypatch):
    from ee.modules.ai.aicser_ai import runtime as R

    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://llm-cpu:8080/v1")
    monkeypatch.delenv("AISER_AICSER_AI_THINKING", raising=False)
    off = {"enable_thinking": False, "reasoning_effort": "none"}
    on = {"enable_thinking": True, "reasoning_effort": "medium"}
    assert R.thinking_kwargs("https://api.openai.com/v1") is None
    assert R.thinking_kwargs(None) is None
    assert R.thinking_kwargs("http://llm-cpu:8080") == off  # no /v1 is the same server
    assert R.thinking_kwargs("http://llm-cpu:8080/v1", "nl2sql", "low") == off
    assert R.thinking_kwargs("http://llm-cpu:8080/v1", "nl2sql", None) == off
    assert R.thinking_kwargs("http://llm-cpu:8080/v1", "error_correction") == on  # a retry may think
    assert R.thinking_kwargs("http://llm-cpu:8080/v1", None, "high") == on
    monkeypatch.setenv("AISER_AICSER_AI_THINKING", "off")
    assert R.thinking_kwargs("http://llm-cpu:8080/v1", "error_correction") == off
    monkeypatch.setenv("AISER_AICSER_AI_THINKING", "on")
    assert R.thinking_kwargs("http://llm-cpu:8080/v1", "nl2sql", "low") == on


def test_gateway_sends_the_switch_and_drops_the_hint(monkeypatch):
    pytest.importorskip("litellm")
    from ee.modules.ai.services import litellm_service as L

    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://llm-cpu:8080/v1")
    monkeypatch.delenv("AISER_AICSER_AI_THINKING", raising=False)
    out = L._apply_aicser_ai_thinking({"model": "openai/qwen3.5-4b", "api_base": "http://llm-cpu:8080/v1",
                                       "_aicser_think_hint": ("error_correction", None)})
    assert "_aicser_think_hint" not in out
    assert out["extra_body"]["chat_template_kwargs"]["enable_thinking"] is True
    cloud = L._apply_aicser_ai_thinking({"model": "gpt-5", "_aicser_think_hint": ("nl2sql", "low")})
    assert cloud == {"model": "gpt-5"}
    greedy = L._apply_aicser_ai_thinking({"api_base": "http://llm-cpu:8080/v1", "temperature": 0,
                                          "_aicser_think_hint": ("error_correction", None)})
    assert greedy["temperature"] == 0.6 and greedy["top_p"] == 0.95  # no greedy thinking: it loops
    warm = L._apply_aicser_ai_thinking({"api_base": "http://llm-cpu:8080/v1", "temperature": 0.9,
                                        "_aicser_think_hint": ("error_correction", None)})
    assert warm["temperature"] == 0.9
    quick = L._apply_aicser_ai_thinking({"api_base": "http://llm-cpu:8080/v1", "temperature": 0,
                                         "_aicser_think_hint": ("nl2sql", "low")})
    assert quick["temperature"] == 0 and "top_p" not in quick
    # A caller's own template settings win over the default.
    own = L._apply_aicser_ai_thinking({"api_base": "http://llm-cpu:8080/v1",
                                       "extra_body": {"chat_template_kwargs": {"enable_thinking": True}}})
    assert own["extra_body"]["chat_template_kwargs"]["enable_thinking"] is True


# ── Nothing leaves the network: embeddings obey residency too ─────────────────────────────────────────────

def test_embeddings_obey_residency(monkeypatch):
    pytest.importorskip("litellm")
    import asyncio

    import litellm

    from ee.modules.ai.services import residency
    from ee.modules.ai.utils import embedding_service as E

    async def only_own_server(org):
        return {"allowed_hosts": ["llm-cpu"]}

    monkeypatch.setattr(residency, "policy_for", only_own_server)
    gemini = {"model": "gemini/text-embedding-004", "api_key": "k", "model_identity": "byok:gemini"}
    own = {"model": "openai/e5", "api_key": "local", "api_base": "http://llm-cpu:8080/v1"}
    assert asyncio.run(E._residency_forbids(gemini))
    assert asyncio.run(E._residency_forbids(own)) is None

    async def org_key(org):
        return gemini

    monkeypatch.setattr(E, "_resolve_org_byok_embedding", org_key)
    cfg, identity = asyncio.run(E._resolve_embedding_routing("org-1"))
    assert cfg is None and identity == E.current_embedding_model_id()  # the platform's embeddings instead

    called = []

    async def never(**kw):
        called.append(kw)
        raise AssertionError("a forbidden embedding endpoint was called")

    monkeypatch.setattr(litellm, "aembedding", never)
    assert asyncio.run(E._get_embedding_api_batch(["private text"], org_cfg=gemini)) == [None]
    assert not called


def test_aicser_ai_only_keeps_litellm_offline(monkeypatch):
    from ee.modules.ai.aicser_ai import runtime as R

    R._reset_for_tests()
    monkeypatch.delenv("LITELLM_LOCAL_MODEL_COST_MAP", raising=False)
    monkeypatch.delenv("AISER_MODEL_RUNTIME_URL", raising=False)
    monkeypatch.setenv("AISER_AICSER_AI_ONLY", "1")
    R.apply_runtime_env(lambda url, key: [])
    import os

    assert os.environ.get("LITELLM_LOCAL_MODEL_COST_MAP") == "True"
    R._reset_for_tests()


def test_fetch_lock_and_offline_verify(tmp_path):
    from ee.modules.ai.aicser_ai import catalog as C
    from ee.modules.ai.aicser_ai import fetch as F

    (tmp_path / "m.gguf").write_bytes(b"weights")
    assert F.verify(tmp_path) == [f"no {F.LOCK_FILE} in {tmp_path}"]
    F.record(tmp_path, "m.gguf", C.get("qwen3.5-4b"), "unsloth/Qwen3.5-4B-GGUF", "abc123", F.sha256_file(tmp_path / "m.gguf"))
    lock = F.read_lock(tmp_path)["m.gguf"]
    assert lock["licence"] == "Apache-2.0" and lock["revision"] == "abc123" and lock["bytes"] == 7
    assert F.verify(tmp_path) == []
    assert F.main(["--verify", "--out", str(tmp_path)]) == 0
    (tmp_path / "m.gguf").write_bytes(b"weightz")  # same size, different bytes
    assert F.verify(tmp_path) == ["m.gguf: SHA-256 differs from the lock"]
    (tmp_path / "m.gguf").unlink()
    assert F.verify(tmp_path) == ["m.gguf: missing"]
    assert F.main(["--verify", "--out", str(tmp_path)]) == 1


# ── SQL gym: data sources, checked labels, held-out split ─────────────────────────────────────────────────

def test_sqlgym_domains_build_and_split():
    pytest.importorskip("duckdb")
    from ee.modules.ai.aicser_ai import sqlgym as G

    assert {d.split for d in G.DOMAINS} == {"train", "eval"}
    assert len([d for d in G.DOMAINS if d.split == "eval"]) >= 3
    for d in G.DOMAINS:
        con = G.connect(d)
        for t in d.tables:
            assert con.execute(f'SELECT COUNT(*) FROM "{t.name}"').fetchone()[0] == t.rows
        # Every foreign key points at a row that exists.
        for t in d.tables:
            for c in t.columns:
                target = getattr(c.gen, "ref", None)
                if target:
                    key = next(x for x in d.tables if x.name == target).columns[0].name
                    orphans = con.execute(f'SELECT COUNT(*) FROM "{t.name}" WHERE "{c.name}" NOT IN '
                                          f'(SELECT "{key}" FROM "{target}")').fetchone()[0]
                    assert orphans == 0, (d.name, t.name, c.name)
    a, b = G.rows_for(G.get("microfinance"), 0), G.rows_for(G.get("microfinance"), 0)
    assert a == b and G.rows_for(G.get("microfinance"), 1) != a  # same seed, same data
    s = G.schema(G.get("coffee_shops"))
    sales = next(t for t in s["tables"] if t["name"] == "sales")
    assert sales["columns"][1]["foreign_key"] == "stores.store_id" and sales["sample_data"]
    assert "TABLE sales (400 rows)" in G.schema_text(s)


def test_sqlgym_vote_and_label():
    pytest.importorskip("duckdb")
    from ee.modules.ai.aicser_ai import sqlgym as G

    con = G.connect(G.get("coffee_shops"))
    right = "SELECT SUM(s.qty * p.unit_price) FROM sales s JOIN products p USING (product_id)"
    same = "select sum(qty*unit_price) from sales join products on sales.product_id = products.product_id"
    wrong = "SELECT SUM(qty) FROM sales"
    v = G.vote(con, [("a", right), ("b", same), ("a", wrong), ("b", "SELECT nope FROM sales"),
                     ("c", "DROP TABLE sales")])
    assert v.fingerprint and v.support == 2 and v.valid == 3 and v.total == 5 and v.supporters == ["a", "b"]
    assert v.sql == min(right, same, key=len)
    assert G.run(con, "SELECT 1; DROP TABLE sales")[1] == "not a single SELECT"
    assert G.label(con, [("a", right), ("b", same), ("c", wrong)]) is not None
    assert G.label(con, [("a", right), ("a", same), ("b", wrong)]) is None   # one teacher agreeing with itself
    assert G.label(con, [("a", right), ("b", wrong), ("c", "SELECT COUNT(*) FROM sales")]) is None
    # Row order doesn't change a result; values do.
    assert G.fingerprint([(1, 2.004), (3, 4.0)]) == G.fingerprint([(3, 4.0), (1, 2.0)])
    ex = G.example("TABLE t", "How many?", "SELECT 1")
    assert json.loads(ex["messages"][-1]["content"])["sql_query"] == "SELECT 1"


def test_sqlgym_examples_keep_eval_domains_out_of_training():
    from ee.modules.ai.aicser_ai import sqlgym as G

    labels = [{"domain": "coffee_shops", "question": "Total cups?", "sql": "SELECT SUM(qty) FROM sales", "lang": "en"},
              {"domain": "restaurant", "question": "Guests?", "sql": "SELECT SUM(guests) FROM orders", "lang": "en"},
              {"domain": "microfinance", "question": "ប្រាក់កម្ចីសរុប?", "en": "Total loans?", "lang": "km",
               "sql": "SELECT SUM(principal_khr) FROM loans"}]
    seen = []
    out = G.build_examples(labels, formatter=lambda s, q: seen.append(q) or f"SCHEMA OF {s['name']}")
    assert [e["domain"] for e in out["train"]] == ["coffee_shops", "microfinance"]
    assert [e["domain"] for e in out["eval"]] == ["restaurant"]
    assert "Total loans?" in seen  # the schema is chosen with the English wording; the question stays Khmer
    user = out["train"][1]["messages"][1]["content"]
    assert "SCHEMA OF microfinance" in user and "ប្រាក់កម្ចីសរុប?" in user
    assert json.loads(out["train"][1]["messages"][2]["content"])["sql_query"].startswith("SELECT SUM(principal_khr)")
    weak = [{**labels[0], "support": 4, "valid": 8}, {**labels[0], "support": 7, "valid": 8}]
    assert len(G.build_examples(weak, formatter=lambda s, q: "")["train"]) == 1  # a 4-of-8 majority is dropped


def test_sqlgym_notebooks_are_private_and_compile(tmp_path):
    from ee.modules.ai.aicser_ai import kaggle as K

    for kw, slug in (({"sqlgym": True}, "aicser-sqlgym-teachers"),
                     ({"train": "unsloth/Qwen3.5-4B", "dataset": "someone/aicser-sqlgym-examples"}, "aicser-sqlgym-train")):
        path = K.write(str(tmp_path / slug), "someone", [], **kw)
        meta = json.loads((path / "kernel-metadata.json").read_text())
        assert meta["id"] == f"someone/{slug}" and meta["is_private"] is True and meta["enable_gpu"] is True
        sources = ["".join(c["source"]) for c in json.loads((path / meta["code_file"]).read_text())["cells"]]
        for src in sources:
            if not src.startswith(("%%", "!", "#")):
                compile(src, slug, "exec")
        assert any(src.startswith("%%writefile sqlgym.py") for src in sources)
        if "train" in kw:
            assert meta["dataset_sources"] == ["someone/aicser-sqlgym-examples"]
            run = sources[-1]
            assert "load_in_4bit=False" in run and "tuned_acc > base_acc" in run  # bf16 LoRA, gated save


def test_picker_only_keeps_the_defaults_and_lists_aicsers_own_model(monkeypatch):
    import os

    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://aicser-llm:8080/v1")
    monkeypatch.setenv("AISER_RUNTIME_TIERS", "0")
    p = R.apply_runtime_env(_lister({"http://aicser-llm:8080/v1": ["aicser-llm-v1.0-e4b"]}))
    assert p.served[0].entry.id == "aicser-llm-v1.0-e4b" and p.served[0].verdict == "ok"
    assert "PRIMARY_MODEL_ENDPOINT" not in os.environ and "REASONING_MODEL_ENDPOINT" not in os.environ
    [entry] = json.loads(os.environ["AISER_PRIVATE_MODELS"])
    assert (entry["model"], entry["api_base"], entry["name"]) == ("openai/aicser-llm-v1.0-e4b", "http://aicser-llm:8080/v1",
                                                                  "Aicser · aicser-llm-v1.0-e4b")


def test_a_model_server_that_starts_after_the_app_is_picked_up(monkeypatch):
    """At startup the server was down; once it answers, its models are registered (no restart needed)."""
    import os

    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://llm:8080")
    monkeypatch.setenv("AISER_RUNTIME_TIERS", "0")

    def boom(url, key):
        raise ConnectionError("refused")

    assert not R.apply_runtime_env(boom).served
    assert R.retry_due() and not R.retry_due()  # once a minute, not on every menu open
    p = R.apply_runtime_env(_lister({"http://llm:8080/v1": ["aicser-llm-v1.0-e4b"]}))
    assert p and p.served
    assert "runtime_aicser-llm-v1_0-e4b" in os.environ["AISER_PRIVATE_MODELS"]
    assert not R.retry_due()  # registered: nothing left to retry
