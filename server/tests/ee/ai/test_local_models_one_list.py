"""One model list for web, desktop and the Model Library: fit, licence, measured scores, the allow-list, and
direct (pinned, checked) file downloads."""
import hashlib
from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.ai.aicser_ai import catalog as C


def test_discover_orders_fitting_then_measured_and_obeys_licence_and_allow_list():
    small = C.discover(ram_gb=8, licence="open")
    assert small and all(m["verdict"] == "ok" for m in small)
    fits = [m for m in small if m["fits"]]
    assert fits and small[: len(fits)] == fits  # what fits comes first
    scores = [(m.get("measured") or {}).get("score") or 0 for m in fits]
    assert scores == sorted(scores, reverse=True)
    assert {m["id"] for m in C.discover(ram_gb=8, allowed=["qwen3.5-4b"])} == {"qwen3.5-4b"}
    inkling = next(m for m in C.discover(ram_gb=16, vram_gb=8, gpu=True) if m["id"] == "inkling-2-mini")
    assert inkling["fits"] is True and inkling["measured"]["score"] == 100  # an 8 GB card + 16 GB RAM runs it
    assert next(m for m in C.discover(ram_gb=16) if m["id"] == "inkling-2-mini")["fits"] is False
    assert C.discover()[0]["fits"] is None  # unknown machine: no guess


def test_measured_numbers_only_for_models_we_measured():
    assert set(C.MEASURED) <= {m.id for m in C.CATALOG}
    assert all(isinstance(v.get("where"), str) for v in C.MEASURED.values())


@pytest.mark.asyncio
async def test_desktop_catalog_comes_from_the_shared_list_with_published_checksums(monkeypatch):
    from ee.modules.agent import device_models as DM

    monkeypatch.delenv("AISER_DEVICE_MODEL_CATALOG", raising=False)
    DM._HF_CACHE.update(at=0.0, models=[])
    with patch.object(DM, "_hf_file", AsyncMock(return_value={"sha256": "a" * 64, "size_bytes": 123})):
        models = await DM.catalog_models()
    ids = {m["id"] for m in models}
    assert "qwen3.5-4b" in ids and "gemma-4-e4b" in ids
    q = next(m for m in models if m["id"] == "qwen3.5-4b")
    assert q["role"] == "planner" and q["url"].startswith("https://huggingface.co/") and q["sha256"] == "a" * 64
    assert q["measured"]["score"] == 96 and q["verdict"] == "ok"
    assert all(C.get(m["id"]).verdict == "ok" for m in models)  # never a custom or non-commercial licence


@pytest.mark.asyncio
async def test_allow_list_refuses_other_models_in_pulls():
    from fastapi import HTTPException

    from src.modules.local_models import router as R

    R._check_allowed("anything", [])  # no list: anything goes
    R._check_allowed("hf.co/unsloth/Qwen3.5-4B-GGUF:Q4_K_M", ["qwen3.5-4b"])
    with pytest.raises(HTTPException) as err:
        R._check_allowed("llama3.2", ["qwen3.5-4b"])
    assert err.value.status_code == 403


@pytest.mark.asyncio
async def test_file_download_is_pinned_checked_and_recorded(tmp_path):
    from ee.modules.ai.aicser_ai import fetch as F

    body = b"GGUF" + b"x" * 1000
    good = hashlib.sha256(body).hexdigest()

    class Stream:
        headers = {"content-length": str(len(body))}

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        def raise_for_status(self):
            return None

        async def aiter_bytes(self, n):
            yield body

    seen = []
    m = C.get("qwen3.5-4b")
    with patch.object(F, "_published", lambda repo, file, rev: ("abc123", good)), \
         patch("httpx.AsyncClient.stream", lambda self, method, url: (seen.append(url), Stream())[1]):
        got = await F.download_async(m, tmp_path, lambda d, t: None)
    assert seen == [f"https://huggingface.co/{m.gguf_repo}/resolve/abc123/{m.gguf_file}"]
    assert (tmp_path / m.gguf_file).read_bytes() == body and got["sha256"] == good
    assert F.read_lock(tmp_path)[m.gguf_file]["revision"] == "abc123"
    with patch.object(F, "_published", lambda repo, file, rev: ("abc123", "0" * 64)), \
         patch("httpx.AsyncClient.stream", lambda self, method, url: Stream()):
        (tmp_path / m.gguf_file).unlink()
        with pytest.raises(ValueError):
            await F.download_async(m, tmp_path)
    assert not (tmp_path / m.gguf_file).exists() and not list(tmp_path.glob(".*.part"))
