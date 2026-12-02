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
    retail = T.TEMPLATES["retail"]
    start = T.items_up_to(retail, "start")
    scale = T.items_up_to(retail, "scale")
    assert {d["key"] for d in start["departments"]} < {d["key"] for d in scale["departments"]}
    assert len(T.items_up_to(retail, "mature")["routines"]) == sum(len(retail["stages"][s]["routines"]) for s in T.STAGES)


@pytest.mark.parametrize("template", list(T.TEMPLATES.values()), ids=list(T.TEMPLATES))
def test_four_stages_and_an_exit_track(template):
    assert list(template["stages"]) == ["start", "operate", "scale", "mature"]
    # Scale folds the old grow and scale steps together; Mature closes the month; Exit keeps the investor pack apart.
    assert {"heads", "routine_runs"} <= {c.get("key") for c in template["stages"]["scale"]["checks"]}
    assert [r["key"] for r in template["stages"]["mature"]["routines"]] == ["month_end_close"]
    assert [a["key"] for a in template["exit"]["assistants"]] == ["investor_relations"]
    stage_keys = {i["key"] for s in T.STAGES for k in ("departments", "apps", "assistants", "routines")
                  for i in template["stages"][s].get(k, [])}
    assert not stage_keys & {i["key"] for k in ("departments", "apps", "assistants", "routines") for i in template["exit"].get(k, [])}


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
    zero = {r["key"]: r for r in bank_kh["stages"]["start"]["routines"]}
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


def test_assistant_starts_include_every_role_once():
    from ee.modules.embed.agents import all_templates

    starts = all_templates()
    roles = [t for t in starts if t["id"].startswith("role:")]
    assert len({t["id"] for t in starts}) == len(starts)
    names = {r["id"]: r for r in roles}
    assert "role:bookkeeper" in names and len(names["role:bookkeeper"]["industries"]) > 3
    assert all(r["system_prompt"] and r["group"] and r["title"] for r in roles)
    # A role that reads and reports never arrives able to act.
    assert names["role:controls"]["abilities"]["actions"] is False


def test_a_function_two_departments_share_is_reused_not_added_again():
    from ee.modules.company.setup import pick_department

    rows = [("a", "Store", "ops"), ("b", "Operations", None), ("c", "Warehouse", None)]
    assert pick_department(rows, "Operations") == "b"      # the same name
    assert pick_department(rows, "Logistics") == "b"       # else the first top-level one
    assert pick_department([("a", "Store", "ops")], "Operations") == "a"
    assert pick_department([], "Operations") is None
