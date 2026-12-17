"""Tests for hybrid AgentMemory recall (vector + air-gapped lexical) and chat thread hydration."""

from __future__ import annotations

from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest

from ee.modules.agent import loop, memory as M


@pytest.mark.asyncio
async def test_recall_hybrid_vector_and_airgapped_lexical_fallback(monkeypatch):
    rows = [
        SimpleNamespace(
            id="m1", scope="org", kind="fact", content="Fiscal year starts April 1",
            project_id=None, source_run_id=None, created_at=None, updated_at=None, embedding=[1.0, 0.0],
        ),
        SimpleNamespace(
            id="m2", scope="user", kind="preference", content="Default currency is USD for banking reports",
            project_id=None, source_run_id=None, created_at=None, updated_at=None, embedding=[0.0, 1.0],
        ),
    ]

    class _Scalars:
        def all(self):
            return rows

    class _Res:
        def scalars(self):
            return _Scalars()

    class _DB:
        async def execute(self, stmt):
            return _Res()

    @asynccontextmanager
    async def fake_session():
        yield _DB()

    async def fake_eff(u, o):
        return {"recall_own": True, "recall_org_project": True}

    monkeypatch.setattr(M, "async_session", fake_session)
    monkeypatch.setattr("src.modules.agent.memory_prefs.effective", fake_eff)

    # Vector mode: prefers m1 ([1, 0])
    async def fake_embed_vec(q):
        return [1.0, 0.0]

    monkeypatch.setattr(M, "_embed", fake_embed_vec)
    vec_hits = await M.recall("00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000002", None, "fiscal")
    assert vec_hits[0]["id"] == "m1"

    # Air-gapped / no embedding model: lexical fallback finds m2 ("banking currency")
    async def fake_embed_none(q):
        return None

    monkeypatch.setattr(M, "_embed", fake_embed_none)
    lex_hits = await M.recall("00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000002", None, "banking currency")
    assert lex_hits[0]["id"] == "m2"


@pytest.mark.asyncio
async def test_system_prompt_hydrates_recent_conversation_turns(monkeypatch):
    async def fake_history(conv_id, limit=6):
        return [
            {"role": "user", "content": "Show NPL by branch"},
            {"role": "assistant", "content": "Branch A is 7.2%."},
            {"role": "user", "content": "Build a dashboard for those"},
        ]

    async def no_instr(*a, **k):
        return ""

    async def no_recall(*a, **k):
        return []

    async def fake_reader(*a, **k):
        return {"organization_name": "Acme"}

    monkeypatch.setattr("ee.modules.ai.utils.conversation_history.get_conversation_history_for_llm", fake_history)
    monkeypatch.setattr(loop.M, "instructions_for", no_instr)
    monkeypatch.setattr(loop.M, "recall", no_recall)
    monkeypatch.setattr("ee.modules.ai.utils.reader_profile.load_reader", fake_reader)
    monkeypatch.setattr("ee.modules.ai.utils.reader_profile.reader_block", lambda r: "Reader")
    monkeypatch.setattr("ee.modules.ai.services.answer_style.tone_line", no_instr)

    run = SimpleNamespace(
        id="r1",
        goal="Build a dashboard for those",
        conversation_id="conv-123",
        context={},
        plan=[],
    )
    caller = SimpleNamespace(user_id="u1", organization_id=None, project_id=None)
    prompt = await loop._system_prompt(run, caller, frontier=True)
    assert "Recent conversation context" in prompt
    assert "Branch A is 7.2%." in prompt
    # Avoid duplicating the current goal
    assert "- user: Build a dashboard for those" not in prompt


@pytest.mark.asyncio
async def test_index_recording_memory_writes_org_or_project_fact(monkeypatch):
    from ee.modules.recordings import ai as rec_ai

    saved = []

    async def fake_eff(u, o):
        return {"learn": True}

    async def fake_remember(**kw):
        saved.append(kw)
        return {"id": "mem1"}

    monkeypatch.setattr("src.modules.agent.memory_prefs.effective", fake_eff)
    monkeypatch.setattr("src.modules.agent.memory.remember", fake_remember)

    rec = SimpleNamespace(user_id="u1", organization_id="org-1", project_id="proj-1", title="Weekly Sync")
    await rec_ai._index_recording_memory(rec, {"ai": {"summary": "Decided to prioritize NPL dashboard."}})
    assert len(saved) == 1
    assert saved[0]["scope"] == "project"
    assert "Weekly Sync" in saved[0]["content"]
    assert "NPL dashboard" in saved[0]["content"]

