"""Auto's router hears what an attached file looks like inside (no rule decides for it)."""

import pytest

from ee.modules.ai.utils import workflow_router as R


class _LLM:
    def __init__(self):
        self.prompts = []

    async def generate_completion_with_tools(self, prompt, **kw):
        self.prompts.append(prompt)
        return {"tool_calls": [{"name": "choose_workflow", "arguments": {"workflow": "agent", "confident": True}}]}


@pytest.mark.asyncio
async def test_the_file_layout_reaches_the_router(monkeypatch):
    monkeypatch.setattr("ee.modules.ai.services.model_tiering.resolve_model_for_node", lambda *a, **k: None)
    llm = _LLM()
    note = "report.xlsx (1 sheet): 'P&L' is laid out as a report: 2 title row(s) above the header, 2 separate blocks."
    d = await R.decide_workflow("chart profit by month", llm, has_data_source=True, file_note=note, cache_scope="t1")
    assert d.workflow == "agent" and "Attached file: report.xlsx" in llm.prompts[0]
    await R.decide_workflow("chart profit by month", llm, has_data_source=True, cache_scope="t1")
    assert "Attached file" not in llm.prompts[1]  # a different file situation is a different decision
