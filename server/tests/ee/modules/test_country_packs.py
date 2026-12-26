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


def test_country_for_timezone_only_when_one_pack_uses_it():
    assert C.country_for_timezone("Asia/Phnom_Penh") == "KH"
    assert C.country_for_timezone("Etc/UTC") is None
    assert C.country_for_timezone(None) is None
    shared = {}
    for code in P.COUNTRIES:
        shared.setdefault(P.merged(code)["timezone"], []).append(code)
    zone = next((tz for tz, codes in shared.items() if len(codes) > 1), None)
    if zone:
        assert C.country_for_timezone(zone) is None


class _Session:
    def __init__(self, settings):
        self.settings = settings

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, *_a, **_k):
        settings = self.settings

        class _R:
            def scalar(self):
                return settings

        return _R()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "stored,tz,expected",
    [
        ({}, "Asia/Phnom_Penh", {"country": "KH"}),
        ({}, "Etc/GMT-3", {"timezone": "Etc/GMT-3"}),
        ({"profile": {"timezone": "Asia/Bangkok"}}, "Asia/Phnom_Penh", None),
        ({"profile": {"country": "SG"}}, "Asia/Phnom_Penh", None),
        ({}, "Not/AZone", None),
        ({}, None, None),
    ],
)
async def test_new_company_starts_in_its_creators_time_zone(monkeypatch, stored, tz, expected):
    saved = []

    async def fake_set_profile(org, user, fields):
        saved.append(fields)

    monkeypatch.setattr(C, "async_session", lambda: _Session(stored))
    monkeypatch.setattr(C, "set_profile", fake_set_profile)
    await C.seed_from_timezone("org-1", "user-1", tz)
    assert saved == ([expected] if expected else [])
