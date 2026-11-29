"""Company templates hold together: every item points at something the company has by then, and the readiness checks
read the company as it is."""
import asyncio

import pytest

from ee.modules.apps.spec import TEMPLATES as APP_TEMPLATES
from ee.modules.company import functions as F
from ee.modules.company import setup as S
from ee.modules.company import templates as T


@pytest.mark.parametrize("template", list(T.TEMPLATES.values()), ids=list(T.TEMPLATES))
def test_every_item_refers_to_something_made_by_its_stage(template):
    keys = set()
    for stage in T.STAGES:
        spec = template["stages"][stage]
        have = T.items_up_to(template, stage)
        departments = {d["key"] for d in have["departments"]}
        assistants = {a["key"] for a in have["assistants"]}
        for d in spec.get("departments", []):
            assert d["function"] in F.FUNCTIONS
        for a in spec.get("apps", []):
            assert a["template"] in APP_TEMPLATES and a["department"] in departments
        for a in spec.get("assistants", []):
            assert a["department"] in departments and a["risk"] in ("low", "medium", "high")
            assert "Ask before" in a["instructions"]
        for r in spec.get("routines", []):
            assert r["assistant"] in assistants and r["frequency"] in ("hourly", "daily", "weekdays", "weekly", "monthly")
        for kind in ("departments", "apps", "assistants", "routines"):
            for item in spec.get(kind, []):
                assert item["key"] not in keys or kind == "departments", item["key"]
                keys.add(item["key"])
        for c in spec.get("checks", []) + spec.get("ready_for", []):
            if c["kind"] == "app_records":
                app = next(a for a in have["apps"] if a["key"] == c["app"])
                assert c["entity"] in [e["name"] for e in APP_TEMPLATES[app["template"]]["entities"]]


def test_a_stage_has_everything_before_it():
    zero = T.items_up_to(T.RETAIL, "zero")
    grow = T.items_up_to(T.RETAIL, "grow")
    assert {d["key"] for d in zero["departments"]} < {d["key"] for d in grow["departments"]}
    assert len(T.items_up_to(T.RETAIL, "exit")["routines"]) == sum(len(T.RETAIL["stages"][s]["routines"]) for s in T.STAGES)


def _chart(**over):
    chart = {"departments": [{"name": "Store", "function": "operations", "head_user_id": None},
                             {"name": "Finance", "function": "finance", "head_user_id": "u1"}],
             "people": [{"user_id": "u1"}, {"user_id": "u2"}],
             "agents": [{"name": "Bookkeeper", "can_act": True, "job": {"title": "x"}, "accountable_left": False,
                         "spend": {"limit_usd": None}},
                        {"name": "Reader", "can_act": False, "job": None, "accountable_left": False, "spend": {"limit_usd": None}}]}
    chart.update(over)
    return chart


def check(c, chart):
    return asyncio.run(S._check(None, "org", None, c, chart))


def test_checks_read_the_company_as_it_is():
    assert check({"kind": "department", "function": "finance"}, _chart())["ok"]
    assert not check({"kind": "department", "function": "risk"}, _chart())["ok"]
    assert not check({"kind": "members", "min": 3}, _chart())["ok"]
    heads = check({"kind": "heads_named"}, _chart())
    assert not heads["ok"] and heads["missing"] == ["Store"]
    # Only assistants that can act need a job and a limit.
    assert check({"kind": "assistants_have_jobs"}, _chart())["ok"]
    limits = check({"kind": "limits_set"}, _chart())
    assert not limits["ok"] and limits["missing"] == ["Bookkeeper"]
    assert not check({"kind": "heads_named"}, _chart(departments=[]))["ok"]


def test_a_country_adds_its_deadlines_and_duties():
    from ee.modules.organizations.country_packs import merged

    bank_kh = T.with_country(T.TEMPLATES["bank"], merged("KH"))
    zero = {r["key"]: r for r in bank_kh["stages"]["zero"]["routines"]}
    operate = {r["key"]: r for r in bank_kh["stages"]["operate"]["routines"]}
    # The NBC returns go to the risk assistant from the start; the monthly tax returns to the treasury assistant,
    # five days before the 20th.
    assert zero["country_duty_0"]["assistant"] == "credit_risk" and "National Bank of Cambodia" in zero["country_duty_0"]["goal"]
    assert operate["country_deadline_0"]["assistant"] == "treasury" and operate["country_deadline_0"]["month_day"] == 15
    assert "as of" in operate["country_deadline_0"]["goal"]
    # Singapore's quarterly GST return is checked monthly; the template itself is never changed.
    retail_sg = T.with_country(T.TEMPLATES["retail"], merged("SG"))
    gst = next(r for r in retail_sg["stages"]["operate"]["routines"] if r["key"] == "country_deadline_0")
    assert gst["assistant"] == "bookkeeper" and gst["month_day"] == 10
    assert not any(r["key"].startswith("country_") for r in T.TEMPLATES["retail"]["stages"]["operate"]["routines"])
    assert T.with_country(T.TEMPLATES["retail"], merged(None)) is T.TEMPLATES["retail"]
