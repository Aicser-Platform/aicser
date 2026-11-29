"""Country packs hold together: every pack has dated, sourced facts, valid tax codes and a known chart."""
import pytest

from ee.modules.organizations import country as C
from ee.modules.organizations import country_packs as P


@pytest.mark.parametrize("code", sorted(P.COUNTRIES))
def test_pack_is_complete_and_sourced(code):
    pack = P.merged(code)
    assert pack["name"] and len(pack["currency"]) == 3 and 1 <= pack["fiscal_year_start_month"] <= 12
    assert pack["sources"] and pack["as_of"] and pack["not_advice"]
    codes = [c["code"] for c in pack["tax"]["codes"]]
    assert len(codes) == len(set(codes)) and all(0 <= c["rate"] <= 100 for c in pack["tax"]["codes"])
    if pack.get("chart_of_accounts"):
        assert pack["chart_of_accounts"] in P.CHARTS
    for d in pack.get("deadlines", []):
        assert d["frequency"] in ("monthly", "bimonthly", "quarterly", "yearly")


def test_region_and_global_layers():
    kh = P.merged("kh")
    assert kh["region_name"] == "Southeast Asia" and "Telegram" in kh["chat"]
    assert P.merged("ZZ")["code"] == "GLOBAL" and P.merged(None)["currency"] == "USD"


def test_vietnam_chart_has_every_posting_role():
    roles = {a["role"] for a in P.CHARTS["vn_circular_133"]}
    assert {"bank", "receivable", "payable", "revenue", "expense", "tax_input", "tax_output", "fx_gain", "fx_loss"} <= roles


def test_profile_validation():
    with pytest.raises(C.CountryError):
        C._clean({"country": "XX"})
    with pytest.raises(C.CountryError):
        C._clean({"currency": "DOLLARS"})
    assert C._clean({"country": "sg", "currency": "sgd"}) == {"country": "SG", "currency": "SGD"}


def test_context_line_names_country_and_date():
    prof = {"profile": {"country": "KH", "currency": "USD", "fiscal_year_start_month": 1}, "pack": P.merged("KH")}
    line = C.context_line(prof)
    assert "Cambodia" in line and P.AS_OF in line and "VAT 10%" in line
    assert C.context_line({"profile": {"country": None}, "pack": P.merged(None)}) == ""
