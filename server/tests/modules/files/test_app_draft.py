"""App from a sentence: the model's definition is validated and repaired once."""

import json
import os

import pytest

os.environ.setdefault("AISER_EDITION", "enterprise")
draft_mod = pytest.importorskip("src.modules.apps.draft")


class FakeLLM:
    def __init__(self, answers):
        self.answers, self.calls = list(answers), []

    async def generate_completion(self, **kw):
        self.calls.append(kw["messages"])
        return {"success": True, "content": self.answers.pop(0)}


GOOD = {"name": "Bike repairs", "entities": [
    {"name": "jobs", "title_field": "customer", "fields": [
        {"name": "customer", "type": "text", "required": True},
        {"name": "status", "type": "choice", "choices": ["Booked", "In repair", "Ready", "Collected"], "default": "Booked"},
        {"name": "parts_cost", "type": "money"}, {"name": "labour", "type": "money"},
        {"name": "total", "type": "formula", "formula": "coalesce(parts_cost, 0) + coalesce(labour, 0)", "result": "money"}]}]}


@pytest.mark.asyncio
async def test_valid_definition_comes_back():
    out = await draft_mod.draft("Track bike repair jobs and what they cost", llm=FakeLLM([json.dumps(GOOD)]))
    assert out["spec"]["entities"][0]["name"] == "jobs"


@pytest.mark.asyncio
async def test_a_wrong_definition_is_sent_back_once_with_the_problem():
    bad = {**GOOD, "entities": [{**GOOD["entities"][0], "fields": GOOD["entities"][0]["fields"] + [
        {"name": "shop", "type": "relation", "relation": "shops"}]}]}
    llm = FakeLLM([json.dumps(bad), json.dumps(GOOD)])
    out = await draft_mod.draft("Track bike repair jobs and what they cost", llm=llm)
    assert out["spec"]["name"] == "Bike repairs"
    assert "shops" in llm.calls[1][-1]["content"]


@pytest.mark.asyncio
async def test_gives_up_after_one_repair():
    with pytest.raises(ValueError):
        await draft_mod.draft("Track bike repair jobs and what they cost", llm=FakeLLM(["no json", "still none"]))


def test_every_app_template_compiles():
    from src.modules.apps.spec import TEMPLATES

    for key, raw in TEMPLATES.items():
        assert draft_mod.check(dict(raw)) is None, key
