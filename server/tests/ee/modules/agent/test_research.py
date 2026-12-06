"""Deep research: wide search, evidence quoted word for word, a written report, and every statement checked."""

from __future__ import annotations

import json

import pytest

from src.modules.agent import research as R

PAGES = {
    "https://stats.gov.kh/retail-2026": {"title": "Retail trade 2026", "text":
        "Official statistics. Retail sales in Cambodia grew 7.2% in 2026, led by modern trade. "
        "Modern trade now accounts for 18% of grocery sales."},
    "https://news.example.com/mart": {"title": "Marts expand", "text":
        "Convenience chains opened 140 new stores in Phnom Penh in 2026, according to the trade association."},
    "https://vendor.example.com/blog": {"title": "Our POS", "text": "Buy our POS. It is the best."},
}


class FakeLLM:
    """Answers each research step the way a model would, including one made-up quote and one unsupported line."""

    def __init__(self):
        self.calls = []

    async def generate_completion(self, prompt="", system_context="", **kw):
        self.calls.append(system_context[:40])
        s = system_context
        if "You plan desk research" in s:
            out = {"sub_questions": [{"question": "How fast is retail growing?", "queries": ["cambodia retail growth 2026"]},
                                     {"question": "How fast are store chains expanding?", "queries": ["phnom penh convenience stores 2026"]}]}
        elif "You extract evidence" in s:
            if "stats.gov.kh" in prompt:
                out = {"kind": "official", "published": "2026", "evidence": [
                    {"sub_question": 0, "claim": "Retail sales grew 7.2% in 2026", "quote": "Retail sales in Cambodia grew 7.2% in 2026"},
                    {"sub_question": 0, "claim": "Invented", "quote": "Retail sales doubled in 2026 across the region"}]}
            elif "news.example.com" in prompt:
                out = {"kind": "news", "published": "2026-05", "evidence": [
                    {"sub_question": 1, "claim": "140 new stores", "quote": "Convenience chains opened 140 new stores in Phnom Penh in 2026"}]}
            else:
                out = {"kind": "company", "evidence": []}
        elif "demanding editor" in s:
            out = {"queries": []}
        elif "checks a research report. For each statement" in s.replace("You check", "checks") or "decide whether the quoted evidence" in s:
            verdicts = []
            for line in prompt.splitlines():
                if ". Statement:" in line:
                    i = int(line.split(".")[0])
                    verdicts.append({"i": i, "verdict": "unsupported" if "tripled" in line else "supported"})
            out = {"verdicts": verdicts}
        elif "without a citation" in s:
            nums = [int(line.split(".")[0]) for line in prompt.splitlines() if "Analysts expect" in line]
            out = {"needs_source": nums}
        elif "You write a research report" in s:
            return {"success": True, "content": (
                "# Cambodia retail 2026\n\n## Key findings\n\n"
                "- Retail sales grew 7.2% in 2026 [E1].\n"
                "- Convenience chains opened 140 stores in Phnom Penh [E2].\n"
                "- Modern trade tripled its share [E1].\n\n"
                "## Outlook\n\nAnalysts expect growth of 9% next year. The rest of this section frames the findings.")}
        else:
            out = {}
        return {"success": True, "content": json.dumps(out)}


@pytest.fixture
def web(monkeypatch):
    from src.modules.ai import web_tools

    async def search(query, org, count=5):
        if "convenience" in query:
            return [{"title": "Marts expand", "url": "https://news.example.com/mart?utm_source=x"},
                    {"title": "Our POS", "url": "https://vendor.example.com/blog"}]
        return [{"title": "Retail trade 2026", "url": "https://stats.gov.kh/retail-2026#top"},
                {"title": "Retail trade 2026", "url": "https://www.stats.gov.kh/retail-2026/"}]

    async def fetch(url, org, max_chars=12000):
        key = R.canonical(url).replace("https://", "https://", 1)
        for k, page in PAGES.items():
            if R.canonical(k) == key:
                return {"url": url, **page}
        raise RuntimeError("404")

    saved = {}

    async def save(caller, args):
        saved.update(args, content=args["markdown"])
        return {"file_id": "doc1", "title": args.get("title"), "url": "/docs/doc1"}

    async def no_sources(org):
        return []

    async def no_connected(*a, **k):
        return 0

    monkeypatch.setattr("src.modules.agent.research_sources.available", no_sources)
    monkeypatch.setattr(R, "_connected", no_connected)
    monkeypatch.setattr(web_tools, "search_web", search)
    monkeypatch.setattr(web_tools, "fetch_page", fetch)
    monkeypatch.setattr("src.modules.office_files.agent_tools.docs_create", save)
    return saved


def test_one_address_however_linked_and_no_site_dominates():
    assert R.canonical("https://www.A.com/x/?utm_source=t&id=3#frag") == R.canonical("https://a.com/x?id=3")
    seen: set = set()
    rows = [{"url": f"https://big.com/{i}"} for i in range(6)] + [{"url": "https://small.org/a"}, {"url": "https://big.com/0#x"}]
    kept = R.diverse(rows, seen, per_domain=3)
    assert [r["url"] for r in kept] == ["https://big.com/0", "https://big.com/1", "https://big.com/2", "https://small.org/a"]


def test_a_quote_must_be_in_the_text_as_written():
    text = "The central bank said inflation was 3.1 percent in March — lower than expected."
    assert R.quote_found("inflation was 3.1 percent in March - lower", text)
    assert R.quote_found("The Central Bank said inflation", text)
    assert not R.quote_found("inflation was 3.4 percent in March", text)
    assert not R.quote_found("3.1", text)  # too short to be a quote


@pytest.mark.asyncio
async def test_research_keeps_only_quoted_evidence_and_removes_what_its_sources_dont_say(web):
    from src.core.tool_registry import ToolCaller

    llm = FakeLLM()
    out = await R.research(ToolCaller(user_id="u", organization_id="o"), llm, "How is Cambodian retail changing?")
    assert out["status"] == "ok" and out["file_id"] == "doc1"
    report = web["content"]
    # The invented quote never became evidence; the vendor page said nothing quotable.
    assert out["read"] == 2
    # Supported statements stay, numbered by source in order of use.
    assert "Retail sales grew 7.2% in 2026 [1]." in report
    assert "opened 140 stores in Phnom Penh [2]" in report
    # Unsupported by its quote, and an unsourced forecast: both removed and counted.
    assert "tripled" not in report and "Analysts expect" not in report
    assert "frames the findings" in report
    assert out["checked"]["removed"] == 2
    assert "## Sources" in report and "stats.gov.kh" in report and "official" in report
    assert out["sources"][0]["kind"] == "official"


@pytest.mark.asyncio
async def test_nothing_quotable_is_said_plainly(web, monkeypatch):
    from src.core.tool_registry import ToolCaller
    from src.modules.ai import web_tools

    async def nothing(query, org, count=5):
        return [{"title": "Our POS", "url": "https://vendor.example.com/blog"}]

    monkeypatch.setattr(web_tools, "search_web", nothing)
    out = await R.research(ToolCaller(user_id="u", organization_id="o"), FakeLLM(), "Anything?")
    assert out["status"] == "no_evidence" and "file_id" not in out


def test_the_tool_is_registered_for_the_agent_with_a_long_timeout():
    from src.core.tool_registry import get_tool_registry

    spec = get_tool_registry().get("deep_research")
    assert spec is not None and spec.untrusted_output and spec.timeout_s >= R.DEPTHS["deep"]["seconds"]
