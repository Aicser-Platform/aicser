"""Company profile: who each field is shared with decides what each audience's assistant reads."""
import pytest

from src.modules.organizations import company_context as CC


def _profile(sharing=None):
    ctx = {"description": "We bake bread", "industry": "Bakery", "size": "2-10", "founded": 2019,
           "website": "https://bread.example", "mission": "Fresh daily", "vision": None, "values": [],
           "priorities": [{"title": "Open a second shop"}], "customers": "Neighbours", "offerings": [],
           "competitors": ["BigBakeCo"], "edge": "Sourdough", "sharing": CC.sharing_of({"sharing": sharing or {}})}
    return {"name": "Bread Co", "context": ctx, "company": {"stage": None, "goals": [], "departments": [], "glossary": []}}


def test_defaults_match_the_old_public_set():
    public = CC.render(_profile(), "public")
    assert "We bake bread" in public and "Fresh daily" in public and "Neighbours" in public
    assert "Bakery" not in public and "second shop" not in public and "BigBakeCo" not in public


def test_none_hides_a_field_from_every_ai():
    p = _profile({"mission": "none", "industry": "none"})
    for audience in ("internal", "public"):
        out = CC.render(p, audience)
        assert "Fresh daily" not in out and "Bakery" not in out


def test_public_can_widen_but_never_for_strategy():
    p = _profile({"industry": "public", "priorities": "public", "competitors": "public"})
    out = CC.render(p, "public")
    assert "Bakery" in out
    assert "second shop" not in out and "BigBakeCo" not in out


def test_clean_drops_unknown_and_never_public_choices():
    out = CC.clean({"sharing": {"mission": "company", "edge": "public", "bogus": "public", "vision": "everyone"}})
    assert out["sharing"] == {"mission": "company"}
    with pytest.raises(CC.ContextError):
        CC.clean({"sharing": ["public"]})
