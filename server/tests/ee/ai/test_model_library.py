"""Model Library: what an admin may install into their own Ollama, and how Ollama pulls it."""

from ee.modules.ai.aicser_ai import catalog as C
from ee.modules.ai.aicser_ai import library as L


def test_ollama_pulls_the_catalog_file_by_its_quant():
    qwen = C.get("qwen3.5-4b")
    assert L.pull_ref(qwen) == "hf.co/unsloth/Qwen3.5-4B-GGUF:Q4_K_M"
    assert L.installable(qwen) is None


def test_licences_decide_and_architectures_ollama_cannot_run_are_sent_elsewhere(monkeypatch):
    surya = C.get("surya-ocr")
    assert "licence" in L.installable(surya).lower()
    inkling = C.get("inkling-2-mini-iq1m")
    assert L.pull_ref(inkling) is None and "AicserAI model server" in L.installable(inkling)
    import dataclasses

    review = dataclasses.replace(C.get("qwen3.5-4b"), verdict="review")
    monkeypatch.delenv("AISER_ALLOW_REVIEW_LICENCES", raising=False)
    assert "custom terms" in L.installable(review)
    monkeypatch.setenv("AISER_ALLOW_REVIEW_LICENCES", "1")
    assert L.installable(review) is None


def test_the_listing_marks_installed_models_and_what_is_pulling():
    rows = L.listing(["hf.co/unsloth/Qwen3.5-4B-GGUF:Q4_K_M"], lambda mid: {"status": "pulling"} if mid == "qwen3.5-9b" else None)
    by = {r["id"]: r for r in rows}
    assert by["qwen3.5-4b"]["installed"] and not by["qwen3.5-9b"]["installed"]
    assert by["qwen3.5-9b"]["pulling"] == {"status": "pulling"}
    assert all(r["gguf_repo"] for r in rows)
