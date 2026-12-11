"""Research beyond web search: public sources read through their own free access, and the person's connected apps."""

from __future__ import annotations

import json

import pytest

from src.core.tool_registry import ToolCaller, ToolSpec, ToolTier
from src.modules.agent import research as R
from src.modules.agent import research_sources as S


def test_telegram_reads_public_previews_only():
    assert S.telegram_preview("https://t.me/somechannel/123") == "https://t.me/somechannel/123?embed=1&mode=tme"
    assert S.telegram_preview("https://t.me/somechannel") == "https://t.me/s/somechannel"
    assert S.telegram_preview("https://t.me/s/somechannel") == "https://t.me/s/somechannel"
    assert S.telegram_preview("https://t.me/joinchat/AbCdEf123") is None  # private invite
    assert S.telegram_preview("https://t.me/+AbCdEf123") is None
    assert S.telegram_preview("https://example.com/somechannel") is None
    markup = ('<div class="tgme_widget_message"><div class="tgme_widget_message_text">Rice prices rose 4% this week.</div>'
              '<time datetime="2026-11-30T08:00:00+00:00"></time></div>')
    assert S.telegram_posts(markup) == [{"text": "Rice prices rose 4% this week.", "date": "2026-11-30"}]


def test_youtube_captions_and_ids():
    assert S.video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3") == "dQw4w9WgXcQ"
    assert S.video_id("https://youtu.be/dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert S.video_id("https://www.youtube.com/shorts/dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert S.video_id("https://www.youtube.com/@channel") is None
    xml = '<transcript><text start="0" dur="2">We grew &#39;fast&#39;</text><text start="2">in <b>2026</b></text></transcript>'
    assert S.caption_text(xml) == "We grew 'fast' in 2026"


def test_openalex_abstract_back_in_order():
    assert S.abstract({"Sales": [0], "rose": [1], "sharply": [3], "very": [2]}) == "Sales rose very sharply"
    assert S.abstract(None) == ""


@pytest.mark.asyncio
async def test_sources_need_their_settings_and_follow_blocked_sites(monkeypatch):
    from src.modules.ai import web_tools

    blocked = {"t.me"}

    async def ok(org, url):
        return not any(f"//{b}/" in url for b in blocked)

    monkeypatch.setattr(web_tools, "outbound_ok", ok)
    monkeypatch.delenv("REDDIT_CLIENT_ID", raising=False)
    ids = {s.id for s in await S.available("o")}
    assert "reddit" not in ids  # Reddit refuses anonymous server reads: only with app credentials
    assert "telegram" not in ids  # an admin blocked t.me
    assert {"wikipedia", "openalex", "hackernews", "youtube", "gdelt"} <= ids
    monkeypatch.setenv("REDDIT_CLIENT_ID", "id")
    monkeypatch.setenv("REDDIT_CLIENT_SECRET", "secret")
    assert "reddit" in {s.id for s in await S.available("o")}


THREAD = ("r/ebikes — Battery fires?\nComments:\n- (120 points) My scooter battery swelled after two winters of "
          "charging in the cold garage.\n- (80 points) Same here, the seller replaced it under warranty.")
CRM = {"tickets": [{"subject": "Scooter battery", "body": "Customer reports the battery swelled after charging overnight."}]}


class FakeLLM:
    def __init__(self):
        self.prompts = {}

    async def generate_completion(self, prompt="", system_context="", **kw):
        s = system_context
        self.prompts.setdefault(s[:30], prompt)
        if "You plan desk research" in s:
            self.prompts["plan_system"] = s
            out = {"sub_questions": [{"question": "What do owners report about battery problems?",
                                      "queries": ["scooter battery swelling"],
                                      "sources": [{"source": "reddit", "query": "scooter battery swelled", "lang": "en"},
                                                  {"source": "madeup", "query": "x"}]}]}
        elif "You choose which of the person's connected tools" in s:
            out = {"calls": [{"tool": "helpdesk_search_tickets", "sub_question": 0, "arguments": {"q": "battery"}},
                             {"tool": "not_offered", "arguments": {}}]}
        elif "You extract evidence" in s:
            if "garage" in prompt:
                out = {"kind": "news", "evidence": [{"sub_question": 0, "claim": "An owner's battery swelled",
                                                     "quote": "My scooter battery swelled after two winters of charging"}]}
            elif "swelled after charging overnight" in prompt:
                out = {"kind": "other", "evidence": [{"sub_question": 0, "claim": "A customer ticket reports swelling",
                                                      "quote": "Customer reports the battery swelled after charging overnight"}]}
            else:
                out = {"evidence": []}
        elif "demanding editor" in s:
            out = {"queries": []}
        elif "decide whether the quoted evidence" in s:
            out = {"verdicts": [{"i": int(line.split(".")[0]), "verdict": "supported"}
                                for line in prompt.splitlines() if ". Statement:" in line]}
        elif "without a citation" in s:
            out = {"needs_source": []}
        elif "You write a research report" in s:
            self.prompts["write_system"] = s
            return {"success": True, "content": "# Batteries\n\n## Key findings\n\n- Owners on Reddit report swelling [E1].\n"
                                                "- A customer ticket reports the same [E2].\n"}
        else:
            out = {}
        return {"success": True, "content": json.dumps(out)}


@pytest.mark.asyncio
async def test_research_uses_the_sources_it_chose_and_the_persons_connected_apps(monkeypatch):
    from src.modules.ai import web_tools

    async def no_web(query, org, count=5, site=None):
        return []

    async def reddit(query, count, lang=None, org=None):
        assert query == "scooter battery swelled" and lang == "en"
        return [{"url": "https://www.reddit.com/r/ebikes/comments/1/battery", "title": "Battery fires? (r/ebikes)",
                 "text": THREAD, "published": "2026-10-01"}]

    fake_reddit = S.Source("reddit", "Reddit", "community discussion", ("reddit.com",), reddit, kind="social")

    async def available(org):
        return [fake_reddit]

    async def ok(org, url):
        return True

    called = {}

    async def tickets(caller, args):
        return CRM

    helpdesk = ToolSpec(name="helpdesk_search_tickets", handler=tickets, tier=ToolTier.READ,
                        description="[Helpdesk] Search support tickets", input_schema={"type": "object"})
    sender = ToolSpec(name="helpdesk_send_reply", handler=tickets, tier=ToolTier.EXTERNAL,
                      description="[Helpdesk] Send a reply", input_schema={"type": "object"})

    async def permitted(caller):
        return {"helpdesk_search_tickets": helpdesk, "helpdesk_send_reply": sender}, {}

    async def search_tools(query, specs, limit=8):
        return [(s, 0.9) for s in specs]

    async def call_as(caller, name, args, client="api", confirm=False):
        called[name] = (args, client)
        return {"status": "ok", "result": CRM}

    saved = {}

    async def save(caller, args):
        saved.update(args, content=args["markdown"])
        return {"file_id": "doc2", "title": args.get("title"), "url": "/docs/doc2"}

    monkeypatch.setattr(web_tools, "search_web", no_web)
    monkeypatch.setattr(web_tools, "outbound_ok", ok)
    monkeypatch.setattr(S, "available", available)
    monkeypatch.setattr("src.modules.tools.router._permitted", permitted)
    monkeypatch.setattr("src.modules.tools.router.call_as", call_as)
    monkeypatch.setattr("src.core.tool_search.search_tools", search_tools)
    monkeypatch.setattr("src.modules.office_files.agent_tools.docs_create", save)

    llm = FakeLLM()
    out = await R.research(ToolCaller(user_id="u", organization_id="o"), llm, "Are scooter batteries a problem?")
    assert out["status"] == "ok"
    # The planner was offered the sources; an unknown one it named was ignored.
    assert "reddit: community discussion" in llm.prompts["plan_system"]
    # Only the read-only connected tool was offered and called, as the person, under the research client.
    assert called == {"helpdesk_search_tickets": ({"q": "battery"}, "research")}
    kinds = {s["url"] or s["title"]: s["kind"] for s in out["sources"]}
    assert kinds["https://www.reddit.com/r/ebikes/comments/1/battery"] == "social"  # the source fixes its kind
    assert "internal" in kinds.values()
    report = saved["content"]
    assert "reddit.com, social, 2026-10-01" in report and "Helpdesk, internal" in report
    # Social evidence is weighed as what people say, not fact.
    assert "never present them as fact" in llm.prompts["write_system"]


@pytest.mark.asyncio
async def test_connected_apps_can_be_left_out(monkeypatch):
    async def boom(*a, **k):
        raise AssertionError("connected apps were read")

    monkeypatch.setattr(R, "_connected", boom)

    async def none(org):
        return []

    monkeypatch.setattr(S, "available", none)
    from src.modules.ai import web_tools

    async def no_web(query, org, count=5, site=None):
        return []

    monkeypatch.setattr(web_tools, "search_web", no_web)
    out = await R.research(ToolCaller(user_id="u", organization_id="o"), FakeLLM(), "Q?", connected=False)
    assert out["status"] == "no_evidence"
