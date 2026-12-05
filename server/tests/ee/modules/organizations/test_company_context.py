"""The company profile every assistant reads: cleaned on the way in, complete for members, and only its public
parts for website visitors and chat groups."""

from __future__ import annotations

import pytest

from src.modules.organizations import company_context as CC


def _profile(**context):
    base = {"description": "", "industry": None, "size": None, "founded": None, "website": None, "mission": None,
            "vision": None, "customers": None, "edge": None, "values": [], "priorities": [], "offerings": [], "competitors": []}
    return {"name": "Kampot Pepper Co", "context": {**base, **context},
            "company": {"stage": "grow", "template": "retail", "departments": [{"name": "Sales", "function": "sales"}],
                        "goals": [{"metric": "Revenue", "op": "gte", "target": 50000.0, "stage": "grow"}]}}


FULL = dict(description="We grow and export Kampot pepper.", industry="Agriculture", size="11-50", website="https://kp.example",
            mission="Fair prices for farmers.", vision="The pepper the world asks for by name.",
            values=[{"name": "Honesty", "meaning": "Say what we see"}],
            priorities=[{"title": "Open the EU market", "why": "Higher margins", "measure": "EU revenue share", "due": "Q4"}],
            customers="Specialty grocers and chefs.", offerings=[{"name": "Red pepper", "about": "Hand picked"}],
            competitors=["Big Spice Ltd"], edge="Geographic indication and direct farm contracts.")


def test_cleaning_trims_validates_and_drops_empty_rows():
    out = CC.clean({"website": "kp.example", "size": "11-50", "founded": "2015", "competitors": ["A", "A", " ", "B"],
                    "values": [{"name": ""}, {"name": "Care", "meaning": "  for  people "}, "Speed"], "mission": " x \n y "})
    assert out["website"] == "https://kp.example" and out["founded"] == 2015 and out["competitors"] == ["A", "B"]
    assert out["values"] == [{"name": "Care", "meaning": "for people"}, {"name": "Speed"}]
    assert out["mission"] == "x \n y"
    for bad in ({"website": "not a site"}, {"size": "huge"}, {"founded": 1200}, {"founded": "soon"}):
        with pytest.raises(CC.ContextError):
            CC.clean(bad)
    assert "industry" not in CC.clean({"nonsense": 1})  # only known fields


def test_members_get_everything_including_priorities_goals_and_country():
    block = CC.render(_profile(**FULL), "internal", "The company is in Cambodia.")
    for part in ("Kampot pepper", "Mission: Fair prices", "Open the EU market", "measured by EU revenue share",
                 "Revenue at least 50000", "Big Spice Ltd", "Geographic indication", "Stage: grow", "Sales",
                 "The company is in Cambodia.", "intent, not results"):
        assert part in block, part


def test_visitors_get_only_what_the_company_would_publish():
    block = CC.render(_profile(**FULL), "public", "")
    assert "Kampot pepper" in block and "Red pepper" in block and "Mission" in block and "kp.example" in block
    for secret in ("EU market", "Big Spice", "Geographic indication", "Revenue at least", "Stage:", "Sales", "Agriculture", "11-50"):
        assert secret not in block, secret


def test_an_empty_profile_adds_nothing_and_long_ones_are_capped():
    empty = {**_profile(), "company": {"stage": None, "template": None, "departments": [], "goals": []}}
    assert CC.render(empty, "internal", "") == ""
    assert CC.render(_profile(), "public", "") == ""  # stage and departments are internal
    long = _profile(offerings=[{"name": f"Product {i}", "about": "x" * 300} for i in range(20)], customers="y" * 1000)
    assert len(CC.render(long, "internal", "")) < CC.BLOCK_MAX + 400


@pytest.mark.asyncio
async def test_the_block_is_cached_until_the_profile_changes(monkeypatch):
    calls = []

    async def get(org):
        calls.append(org)
        return _profile(**FULL)

    monkeypatch.setattr(CC, "get", get)
    CC.forget("org-1")
    first = await CC.prompt_block("org-1", "public")
    assert await CC.prompt_block("org-1", "public") == first and len(calls) == 1
    CC.forget("org-1")
    await CC.prompt_block("org-1", "public")
    assert len(calls) == 2
    assert await CC.prompt_block(None) == ""


def test_insights_use_the_company_profile_over_one_persons_signup_answers():
    from ee.modules.ai.utils.prompt_context import get_audience_context_line

    prefs = {"industry": "Banking", "company": "Old name", "company_context": "About the company (set by its admins):\n- Company: Kampot Pepper Co."}
    line = get_audience_context_line({"agent_context": {"metadata": {"user_preferences": prefs}}})
    assert "Kampot Pepper Co" in line and "Banking" not in line and "Old name" not in line


def test_approved_company_terms_reach_members_only():
    prof = _profile(**FULL)
    prof["company"]["glossary"] = [{"name": "GMV", "definition": "Gross merchandise value before refunds", "synonyms": ["gross sales"]}]
    assert "GMV (also gross sales): Gross merchandise value" in CC.render(prof, "internal", "")
    assert "GMV" not in CC.render(prof, "public", "")


@pytest.mark.asyncio
async def test_no_project_means_no_department_line():
    assert await CC.department_line("org", None) == "" and await CC.department_line(None, "p") == ""
