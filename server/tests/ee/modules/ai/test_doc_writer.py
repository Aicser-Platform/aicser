"""Docs writing help: the right task, grounded in the selection, and refusals in plain words."""

import json

import pytest

from src.modules.ai.services.doc_writer import assist


class FakeLLM:
    def __init__(self, reply):
        self.reply, self.prompts = reply, []

    async def generate_completion(self, prompt, system_context, **kw):
        self.prompts.append((prompt, system_context))
        return {"success": True, "content": json.dumps(self.reply)}


@pytest.mark.asyncio
async def test_rewrites_the_selection_with_its_context():
    llm = FakeLLM({"text": "Shorter text.", "note": ""})
    out = await assist(action="shorter", selection="A long sentence about the studio.", before="Intro.", after="Next.",
                       title="Handbook", litellm_service=llm)
    assert out == {"success": True, "text": "Shorter text.", "note": "", "mode": "replace"}
    prompt, system = llm.prompts[0]
    assert "half as long" in prompt and "Intro." in prompt and "Next." in prompt and "Never invent" in system


@pytest.mark.asyncio
async def test_summaries_and_continuations_go_after_the_selection():
    llm = FakeLLM({"text": "- one\n- two"})
    assert (await assist(action="summarize", selection="Text", litellm_service=llm))["mode"] == "insert_after"


@pytest.mark.asyncio
@pytest.mark.parametrize("kw,needle", [
    ({"action": "nope", "selection": "x"}, "Unknown action"),
    ({"action": "rewrite", "selection": "  "}, "Select some text"),
    ({"action": "custom", "selection": "x"}, "Say what to do"),
    ({"action": "translate", "selection": "x"}, "Choose the language"),
])
async def test_refuses_in_plain_words(kw, needle):
    out = await assist(litellm_service=FakeLLM({}), **kw)
    assert not out["success"] and needle in out["error"]


@pytest.mark.asyncio
async def test_an_empty_answer_is_an_error_not_a_blank_insert():
    out = await assist(action="rewrite", selection="x", litellm_service=FakeLLM({"text": ""}))
    assert not out["success"]
