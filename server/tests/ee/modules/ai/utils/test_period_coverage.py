"""A period that hasn't ended reads low: it is called "to date" and left out of trends."""

from datetime import date

import pandas as pd

import ee.modules.ai.services.insight_statistics as stats
import ee.modules.ai.utils.descriptive_analytics as descriptive
from ee.modules.ai.utils.data_profiler import DataProfile
from ee.modules.ai.utils.period_coverage import in_progress_period, to_date_note

TODAY = date(2026, 12, 10)
MONTHS = ["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]


def _fixed(values, today=None):
    return in_progress_period(values, today=TODAY)


def test_current_month_is_to_date():
    partial = in_progress_period(MONTHS, today=TODAY)
    assert partial == {"date": "2026-12", "grain": "month", "coverage_pct": 32}


def test_finished_series_and_irregular_dates_are_left_alone():
    assert in_progress_period(MONTHS[:-1], today=TODAY) is None
    assert in_progress_period(["2026-01-03", "2026-02-19", "2026-12-01"], today=TODAY) is None
    # Nearly over: close enough to whole to compare.
    assert in_progress_period(MONTHS, today=date(2026, 12, 31)) is None


def test_quarters_weeks_and_month_labels():
    assert in_progress_period(["2026-04-01", "2026-07-01", "2026-10-01"], today=TODAY)["date"] == "2026 Q4"
    assert in_progress_period(["2026-11-23", "2026-11-30", "2026-12-07"], today=TODAY)["grain"] == "week"
    assert in_progress_period(["2026-10", "2026-11", "2026-12"], today=TODAY)["date"] == "2026-12"


def test_note_says_to_date_not_drop():
    note = to_date_note({"date": "2026-12", "grain": "month", "coverage_pct": 32}, 120)
    assert "to date" in note and "120 so far" in note
    assert to_date_note(None) == ""


def test_descriptive_summary_compares_whole_months_only(monkeypatch):
    monkeypatch.setattr(descriptive, "in_progress_period", _fixed)
    df = pd.DataFrame({"month": MONTHS, "revenue": [100.0, 110.0, 120.0, 130.0, 140.0, 40.0]})
    profile = DataProfile(time_column="month", metric_columns=["revenue"])
    out = descriptive.generate_descriptive_summary(df, profile).to_dict()
    assert out["in_progress_period"]["date"] == "2026-12"
    assert out["in_progress_period"]["value"] == 40.0
    assert out["period_over_period"]["last_value"] == 140.0
    assert out["period_over_period"]["direction"] == "up"
    assert out["trend"]["direction"] == "increasing"


def test_dashboard_signals_skip_the_part_month(monkeypatch):
    monkeypatch.setattr(stats, "in_progress_period", _fixed)
    rows = [{"month": m, "revenue": v} for m, v in zip(MONTHS, [100, 110, 120, 130, 140, 40])]
    signals = stats.compute_section_signals(rows)
    assert signals["trend"]["direction"] == "up"
    assert signals["in_progress"]["value"] == 40
    assert not any(o.get("label") == "2026-12-01" for o in signals.get("outliers", []))
    assert "TO DATE" in stats.format_signals_for_prompt(signals)
