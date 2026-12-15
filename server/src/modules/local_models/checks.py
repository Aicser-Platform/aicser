"""What a connected model can do, asked of the model server itself: how much it reads at once, how fast it answers,
whether it calls tools (Agent mode needs that) and whether it reads images (it names the colour of a small square).

A person connecting a model shouldn't need to know any of this. The checks are a few tiny requests over the OpenAI
protocol every supported server speaks; the result is kept with the server's settings and decides the model's time
limits, how much history it is sent, whether Agent mode may use it, and the short "can do" line in the model menu.

``Connection`` also carries what a company network asks of a call: extra headers (an AI gateway's key or tenant),
its own certificate authority, and a proxy.
"""

from __future__ import annotations

import re
import ssl
import time
from dataclasses import dataclass, field
from typing import Any, Dict, Optional

import httpx

from .engines import root

# A 16×16 blue square. Blue, not red: a model that can't see may still guess the commonest colour, red.
_BLUE_PNG = ("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOQ939AEmIY1TCqYfhqAADP8k4QuwJxWQAAAABJRU5E"
             "rkJggg==")
_TOOL = {"type": "function", "function": {
    "name": "get_weather", "description": "Today's weather in a city.",
    "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}}

SPEED_PROMPT = "Count from 1 to 40, numbers separated by commas, nothing else."
SPEED_TOKENS = 120
# Long enough that reading it takes measurable time, short enough for a CPU (about 15 s at 36 tokens a second).
READING_LINE = "The branch counted its stock, checked the totals and sent the report to the main office. "
READING_LINES = 30
READING_TIMEOUT_S = 90.0
NO_THINKING = {"enable_thinking": False}
# Room for a model that thinks anyway (a template that ignores the switch) to still reach the tool call.
TOOL_CHECK_TOKENS = 1024

# Tokens a second: at or above FAST answers read as instant; below SLOW the model suits chat, not long tasks.
FAST_TPS = 20.0
SLOW_TPS = 6.0
# The first check may meet a model still loading into memory (minutes on a CPU): it gets the longest wait.
FIRST_CHECK_S = 240.0
MAX_CHECK_S = 300.0


@dataclass
class Connection:
    endpoint: str
    api_key: str = ""
    headers: Dict[str, str] = field(default_factory=dict)
    ca_cert: str = ""  # PEM text of the company's certificate authority
    proxy: str = ""

    @property
    def base(self) -> str:
        return root(self.endpoint)

    def verify(self) -> Any:
        """True (public certificates) or a context that also trusts the company's own authority."""
        if not self.ca_cert.strip():
            return True
        ctx = ssl.create_default_context()
        ctx.load_verify_locations(cadata=self.ca_cert)
        return ctx

    def all_headers(self) -> Dict[str, str]:
        out = dict(self.headers or {})
        if self.api_key:
            out.setdefault("Authorization", f"Bearer {self.api_key}")
        return out

    def client(self, timeout: float) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout, verify=self.verify(), proxy=self.proxy or None,
                                 headers=self.all_headers(), follow_redirects=False)


_HEADER_NAME = re.compile(r"[A-Za-z0-9!#$%&'*+.^_`|~-]+")


def clean_headers(raw: Any) -> Dict[str, str]:
    """Header names and values a person may set: no line breaks, nothing that would change how the call is routed.
    Raises ValueError with a message for the person."""
    out: Dict[str, str] = {}
    if not isinstance(raw, dict):
        return out
    if len(raw) > 20:
        raise ValueError("At most 20 headers.")
    for name, value in raw.items():
        n, v = str(name or "").strip(), str(value if value is not None else "").strip()
        if not n:
            continue
        if len(n) > 100 or len(v) > 4000 or any(c in n + v for c in "\r\n\0") or not _HEADER_NAME.fullmatch(n):
            raise ValueError(f"The header {n[:40]!r} isn't valid.")
        if n.lower() in ("host", "content-length", "transfer-encoding", "connection", "content-type"):
            raise ValueError(f"The header {n} is set by Aicser and can't be changed.")
        out[n] = v
    return out


def valid_ca_cert(text: str) -> bool:
    """A PEM certificate this machine can load (an empty value is valid: public certificates only)."""
    if not (text or "").strip():
        return True
    try:
        ssl.create_default_context().load_verify_locations(cadata=text)
        return True
    except (ssl.SSLError, ValueError):
        return False


async def _get(client: httpx.AsyncClient, url: str) -> Any:
    try:
        r = await client.get(url)
        return r.json() if r.status_code == 200 else None
    except (httpx.HTTPError, ValueError):
        return None


def _int(v: Any) -> Optional[int]:
    try:
        n = int(v)
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


async def context_size(conn: Connection, kind: str, model: str) -> Optional[int]:
    """Tokens the server reads at once for this model, as the server reports it (None when it doesn't say)."""
    base = conn.base
    async with conn.client(15) as c:
        if kind == "ollama":
            try:
                r = await c.post(f"{base}/api/show", json={"model": model})
                info = (r.json() or {}).get("model_info") or {} if r.status_code == 200 else {}
            except (httpx.HTTPError, ValueError):
                info = {}
            # The model's own limit; what it runs with is the num_ctx Aicser sends (the person's setting).
            return next((_int(v) for k, v in info.items() if k.endswith(".context_length")), None)
        if kind == "lmstudio":
            listed = await _get(c, f"{base}/api/v0/models")
            for m in (listed or {}).get("data") or []:
                if isinstance(m, dict) and m.get("id") == model:
                    return _int(m.get("loaded_context_length")) or _int(m.get("max_context_length"))
        if kind in ("llamacpp", "openai", "mlx"):
            props = await _get(c, f"{base}/props")
            if isinstance(props, dict):
                n = _int((props.get("default_generation_settings") or {}).get("n_ctx")) or _int(props.get("n_ctx"))
                if n:
                    return n
        listed = await _get(c, f"{base}/v1/models")  # vLLM and SGLang say max_model_len; some gateways context_length
        for m in (listed or {}).get("data") or []:
            if isinstance(m, dict) and m.get("id") == model:
                return (_int(m.get("max_model_len")) or _int(m.get("context_length"))
                        or _int((m.get("meta") or {}).get("n_ctx_train")))
        if kind == "sglang":
            info = await _get(c, f"{base}/get_model_info")
            if isinstance(info, dict):
                return _int(info.get("context_length")) or _int(info.get("max_total_num_tokens"))
    return None


async def _chat(conn: Connection, model: str, body: Dict[str, Any], timeout: float) -> Dict[str, Any]:
    """Thinking off where the server's chat template allows it: a thinking model otherwise spends a short
    check's tokens on reasoning and never reaches the answer or the tool call. A server that refuses the
    option is asked again without it."""
    payload = {"model": model, "stream": False, **body}
    async with conn.client(timeout) as c:
        r = await c.post(f"{conn.base}/v1/chat/completions", json={**payload, "chat_template_kwargs": NO_THINKING})
        if r.status_code in (400, 422):
            r = await c.post(f"{conn.base}/v1/chat/completions", json=payload)
        if r.status_code != 200:
            raise RuntimeError(f"{r.status_code}: {r.text[:200]}")
        return r.json()


def _said(resp: Dict[str, Any]) -> str:
    msg = ((resp.get("choices") or [{}])[0] or {}).get("message") or {}
    return f"{msg.get('content') or ''} {msg.get('reasoning_content') or ''}".lower()


def speed_label(tokens_per_s: Optional[float]) -> str:
    if tokens_per_s is None:
        return "unknown"
    return "fast" if tokens_per_s >= FAST_TPS else "ok" if tokens_per_s >= SLOW_TPS else "slow"


def _writing_speed(resp: Dict[str, Any], took: float) -> Optional[float]:
    """Tokens a second: the server's own measure when it gives one (llama.cpp timings), else tokens over time."""
    reported = (resp.get("timings") or {}).get("predicted_per_second")
    if isinstance(reported, (int, float)) and reported > 0:
        return round(float(reported), 1)
    produced = _int((resp.get("usage") or {}).get("completion_tokens"))
    if not produced:
        return None
    return round(produced / max(took, 0.05), 1)


async def reading_speed(conn: Connection, model: str) -> Optional[float]:
    """Tokens a second the model reads a request at: what decides how long a long request keeps a person waiting.
    The server's own measure when it gives one (llama.cpp timings), else request tokens over the time to the first
    word. The opening differs every time, so nothing is answered from the server's prompt cache."""
    prompt = f"Note {time.time_ns()}. " + READING_LINE * READING_LINES + "Reply with the single word OK."
    t0 = time.monotonic()
    try:
        resp = await _chat(conn, model, {"messages": [{"role": "user", "content": prompt}], "max_tokens": 1,
                                         "temperature": 0}, READING_TIMEOUT_S)
    except httpx.TimeoutException:
        return round(len(prompt) / 5 / READING_TIMEOUT_S, 1)  # slower than this
    except Exception:  # noqa: BLE001 - unreachable or refused: not known
        return None
    reported = (resp.get("timings") or {}).get("prompt_per_second")
    if isinstance(reported, (int, float)) and reported > 0:
        return round(float(reported), 1)
    read = _int((resp.get("usage") or {}).get("prompt_tokens"))
    return round(read / max(time.monotonic() - t0, 0.05), 1) if read else None


def timeout_scale(profile: Optional[Dict[str, Any]]) -> float:
    """How much longer than a cloud model this one may take (1 = cloud speed, at most 10)."""
    tps = (profile or {}).get("tokens_per_s")
    if not tps:
        return 1.0
    return max(1.0, min(10.0, FAST_TPS * 2 / float(tps)))


async def run_checks(conn: Connection, kind: str, model: str) -> Dict[str, Any]:
    """Context, speed, tools and images for one model. Never raises: a failed check is reported, not thrown."""
    out: Dict[str, Any] = {"checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    out["context"] = await _safe(context_size(conn, kind, model))
    t0 = time.monotonic()
    try:
        resp = await _chat(conn, model, {"messages": [{"role": "user", "content": "Reply with the single word OK."}],
                                         "max_tokens": 24, "temperature": 0}, FIRST_CHECK_S)
    except Exception as exc:  # noqa: BLE001 - unreachable, refused or too slow: the model can't be used as is
        out.update(ok=False, error=_short(exc), speed="unknown", tools=None, vision=None)
        return out
    took = time.monotonic() - t0
    out.update(ok=True, seconds=round(took, 2))
    wait = min(MAX_CHECK_S, max(60.0, took * 8))
    # Writing speed from a reply long enough to measure (a one-word reply measures only the start-up delay).
    try:
        t1 = time.monotonic()
        counted = await _chat(conn, model, {"messages": [{"role": "user", "content": SPEED_PROMPT}],
                                            "max_tokens": SPEED_TOKENS, "temperature": 0}, wait)
        out["tokens_per_s"] = _writing_speed(counted, time.monotonic() - t1)
    except Exception:  # noqa: BLE001 - the model answered once; its speed is simply unknown
        out["tokens_per_s"] = None
    out["speed"] = speed_label(out["tokens_per_s"])
    out["read_tokens_per_s"] = await _safe(reading_speed(conn, model))
    try:
        tool = await _chat(conn, model, {"messages": [{"role": "user", "content": "What is the weather in Paris? Use the tool."}],
                                         "tools": [_TOOL], "tool_choice": "auto", "max_tokens": TOOL_CHECK_TOKENS,
                                         "temperature": 0}, wait)
        calls = ((tool.get("choices") or [{}])[0].get("message") or {}).get("tool_calls") or []
        out["tools"] = any(((c or {}).get("function") or {}).get("name") == "get_weather" for c in calls)
    except Exception:  # noqa: BLE001 - a server that refuses tools: the model can't take actions
        out["tools"] = False
    try:
        seen = await _chat(conn, model, {"messages": [{"role": "user", "content": [
            {"type": "text", "text": "What colour is this square? Answer with one word."},
            {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{_BLUE_PNG}"}}]}],
            "max_tokens": 60, "temperature": 0}, wait)
        out["vision"] = "blue" in _said(seen)
    except Exception:  # noqa: BLE001 - no image support on this server or model
        out["vision"] = False
    return out


async def _safe(coro: Any) -> Any:
    try:
        return await coro
    except Exception:  # noqa: BLE001 - a size the server doesn't report is simply unknown
        return None


def _short(exc: Exception) -> str:
    text = str(exc) or type(exc).__name__
    if isinstance(exc, httpx.TimeoutException):
        return "No answer in time: the model may still be loading, or this machine is too slow for it."
    if isinstance(exc, httpx.ConnectError):
        return "Couldn't reach the server at this address."
    return text[:200]
