"""Approvals, timed automations, filters from words, form logic and drafts, spreadsheet → app."""

import json
import os
from datetime import date

import pytest

os.environ.setdefault("AISER_EDITION", "enterprise")
spec_mod = pytest.importorskip("src.modules.apps.spec")
from src.modules.apps import assist, automations, forms, from_file, work  # noqa: E402
from src.modules.apps.records import AppError  # noqa: E402

BILLS = {"name": "AP", "entities": [
    {"name": "suppliers", "title_field": "name", "fields": [{"name": "name", "type": "text", "required": True}]},
    {"name": "bills", "title_field": "number", "fields": [
        {"name": "number", "type": "text", "required": True},
        {"name": "supplier", "type": "relation", "relation": "suppliers"},
        {"name": "total", "type": "money"},
        {"name": "due_date", "type": "date"},
        {"name": "approver_email", "type": "email"},
        {"name": "status", "type": "choice", "choices": ["To approve", "Approved", "Rejected", "Paid"], "default": "To approve",
         "required": True}]}]}


def spec():
    return spec_mod.parse(BILLS)


def test_approval_action_is_checked():
    bills = spec().entity("bills")
    ok = {"approvers": ["cfo@co.com", "{approver_email}"], "field": "status", "approved": "Approved", "rejected": "Rejected"}
    work.check_approve_action(ok, bills)
    for bad in ({**ok, "approvers": []}, {**ok, "approvers": ["{total}"]}, {**ok, "field": "total"},
                {**ok, "approved": "OK"}, {**ok, "mode": "most"}):
        with pytest.raises(ValueError):
            work.check_approve_action(bad, bills)


def test_timed_automation_is_validated_and_dated():
    a = automations.normalize([{"name": "Due soon", "entity": "bills", "on": ["schedule"],
                                "schedule": {"field": "due_date", "offset_days": -2},
                                "when": [{"field": "status", "op": "ne", "value": "Paid"}],
                                "actions": [{"type": "remind", "people": ["{approver_email}"], "title": "{record_title} due soon"}]}],
                              spec(), [], "u1")[0]
    assert a["schedule"] == {"field": "due_date", "offset_days": -2}
    # two days before the due date: records due on or before the day after tomorrow
    assert automations.timer_date(a, date(2026, 1, 10)) == date(2026, 1, 12)
    with pytest.raises(ValueError):
        automations.normalize([{**a, "schedule": {"field": "number"}}], spec(), [], "u1")
    with pytest.raises(ValueError):
        automations.normalize([{**a, "on": ["schedule", "create"]}], spec(), [], "u1")


def test_filter_conditions_keep_only_real_fields_and_choices():
    bills = spec().entity("bills")
    out = assist.check_conditions(bills, [
        {"field": "total", "op": "gt", "value": 1000}, {"field": "status", "op": "eq", "value": "approved"},
        {"field": "colour", "op": "eq", "value": "red"}, {"field": "total", "op": "explode", "value": 1},
        {"field": "status", "op": "eq", "value": "Lost"}, {"field": "due_date", "op": "empty", "value": "x"}])
    assert out == [{"field": "total", "op": "gt", "value": 1000}, {"field": "status", "op": "eq", "value": "Approved"},
                   {"field": "due_date", "op": "empty", "value": None}]


def test_linked_tables_come_first_for_samples():
    assert [e.name for e in assist._order(spec())] == ["suppliers", "bills"]


class _View:
    def __init__(self, config):
        self.config = config


def test_form_rules_hide_questions_and_their_answers():
    v = _View({"fields": ["kind", "detail", "email"], "rules": [{"field": "detail", "when": {"field": "kind", "op": "eq", "value": "Other"}}]})
    assert forms.shown(v, {"kind": "Bug"}) == ["kind", "email"]
    assert forms.shown(v, {"kind": "Other"}) == ["kind", "detail", "email"]
    assert forms.submission(v, {"kind": "Bug", "detail": "x", "email": "a@b.co"}) == {"kind": "Bug", "email": "a@b.co"}


def test_form_config_refuses_hiding_a_required_question():
    bills = spec().entity("bills")
    with pytest.raises(AppError):
        forms.check_config(bills, {"fields": ["number", "total"], "rules": [
            {"field": "number", "when": {"field": "total", "op": "not_empty"}}]})
    cfg = forms.check_config(bills, {"fields": ["number", "total", "approver_email"], "sections": [
        {"title": "Bill", "fields": ["number", "total"]}, {"title": "Who", "fields": ["approver_email", "ghost"]}],
        "confirm_email_field": "approver_email", "url_prefill": ["number", "status"]})
    assert cfg["sections"][1]["fields"] == ["approver_email"] and cfg["url_prefill"] == ["number"]
    with pytest.raises(AppError):
        forms.check_config(bills, {"fields": ["number"], "confirm_email_field": "number"})


def test_spreadsheet_profile_measures_columns():
    data = ("Invoice,Customer,Amount,Date,Status,Contact\n" + "\n".join(
        f"INV-{i},{['Acme', 'Globex', 'Initech'][i % 3]},\"{i * 100}.50\",2026-01-{i % 28 + 1:02d},{['Open', 'Paid'][i % 2]},"
        f"p{i}@acme.com" for i in range(1, 40))).encode()
    frames = from_file.read_frames(data, "sales.csv")
    cols = {c["column"]: c for c in from_file.profile(frames["Sheet1"])}
    assert cols["Customer"]["distinct"] == 3 and cols["Amount"]["numeric"] == 1.0
    assert cols["Date"]["dates"] >= 0.9 and cols["Contact"]["emails"] == 1.0
    assert from_file._check_columns({"entities": [{"name": "sales", "fields": [{"name": "amount"}]}]},
                                    {"Sheet1|Amount": {"entity": "sales", "field": "amount"}},
                                    {"Sheet1": {"columns": list(cols.values())}}) is None
    assert from_file._check_columns({"entities": []}, {"Sheet1|Nope": {"entity": "x", "field": "y"}},
                                    {"Sheet1": {"columns": list(cols.values())}})


@pytest.mark.asyncio
async def test_spreadsheet_design_is_checked_and_repaired():
    data = b"Name,Team,Start\nAda,Data,2026-01-02\nLin,Ops,2026-02-03\n"
    good = {"spec": {"name": "People", "entities": [
        {"name": "teams", "title_field": "name", "fields": [{"name": "name", "type": "text", "required": True}]},
        {"name": "people", "title_field": "name", "fields": [
            {"name": "name", "type": "text", "required": True}, {"name": "team", "type": "relation", "relation": "teams"},
            {"name": "start", "type": "date"}]}]},
        "columns": {"Sheet1|Name": {"entity": "people", "field": "name"}, "Sheet1|Team": {"entity": "people", "field": "team"},
                    "Sheet1|Start": {"entity": "people", "field": "start"}}}
    bad = {**good, "columns": {**good["columns"], "Sheet1|Start": {"entity": "people", "field": "begins"}}}

    class LLM:
        def __init__(self):
            self.answers = [json.dumps(bad), json.dumps(good)]

        async def generate_completion(self, **kw):
            return {"success": True, "content": self.answers.pop(0)}

    out = await from_file.propose(data, "people.csv", llm=LLM())
    assert [e["name"] for e in out["spec"]["entities"]] == ["teams", "people"]


def test_export_names_are_safe_and_unique():
    from src.modules.workspace.export import _safe

    used = set()
    assert _safe("Q3 report/final?.json", used) == "Q3 report_final_.json"
    assert _safe("Q3 report/final?.json", used) == "Q3 report_final_ (2).json"
    assert _safe("", used) == "untitled"


def test_background_writes_say_who_acted():
    from src.modules.apps.records import _VIA_KIND

    kind = lambda via: next((k for p, k in _VIA_KIND if via and via.startswith(p)), None)  # noqa: E731
    assert kind("automation:abc") == "automation" and kind("approval:1") == "approval" and kind("form:9") == "form"
    assert kind("ai") == "ai" and kind("sample") == "sample" and kind(None) is None


def test_record_surface_pins_record_tools():
    from src.modules.agent import surfaces as SF

    s = SF.clean({"kind": "app_record", "id": "0b1c5f7e-1f8a-4c55-9d1e-2c1b0b8f9a10", "title": "Leak", "where": "app x, table jobs"})
    assert s and "apps__update_record" in SF.tools_for(s) and "apps__add_record_comment" in SF.tools_for(s)


def test_form_question_styles_theme_and_redirect_are_checked():
    spec_ = spec_mod.parse({"name": "Survey", "entities": [{"name": "answers", "title_field": "name", "fields": [
        {"name": "name", "type": "text", "required": True}, {"name": "score", "type": "integer", "min": 0, "max": 10},
        {"name": "topic", "type": "choice", "choices": ["Price", "Service"]}, {"name": "ok", "type": "boolean"},
        {"name": "photo", "type": "file"}]}]})
    e = spec_.entity("answers")
    cfg = forms.check_config(e, {"fields": ["name", "score", "topic", "ok", "photo"], "layout": "one_by_one",
                                 "questions": {"score": {"display": "nps"}, "topic": {"display": "cards"}, "ok": {"display": "yes_no"}},
                                 "theme": {"accent": "#0F766E", "align": "center"}, "redirect_url": "https://example.com/thanks",
                                 "notify": ["owner@example.com", "not-an-email"]})
    assert cfg["layout"] == "one_by_one" and cfg["questions"]["score"]["display"] == "nps"
    assert cfg["theme"] == {"accent": "#0F766E", "align": "center"} and cfg["notify"] == ["owner@example.com"]
    for bad in ({"questions": {"name": {"display": "rating"}}}, {"questions": {"score": {"display": "cards"}}},
                {"redirect_url": "http://insecure.example"}, {"questions": {"topic": {"display": "spinner"}}}):
        with pytest.raises(AppError):
            forms.check_config(e, {"fields": ["name", "score", "topic"], **bad})
