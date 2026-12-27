"""A data source's own refresh: its moving date window in widget SQL, whether its data may be out of date, and a run
that records how it went and tells the admins when it fails."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from src.modules.dashboards import parameters as P
from src.modules.dashboards.chart_data_cache import build_chart_data_cache_key
from src.modules.dashboards.operations import with_parameters
from src.modules.data import refresh_schedule as R
from src.modules.data.models import DataSource, DataSourceRefresh

NOW = datetime(2026, 3, 10, 23, 30, tzinfo=timezone.utc)
HOURLY = {"every": "hours", "interval": 1, "minute": 0, "tz": "UTC"}


def _row(**kw):
    base = dict(data_source_id="s1", rule=HOURLY, window_days=30, enabled=True, notify=True, status="ok", failures=0,
                last_success_at=NOW - timedelta(minutes=30), last_run_at=None, next_run_at=None, updated_by=None)
    return DataSourceRefresh(**{**base, **kw})


def test_window_is_inclusive_start_and_exclusive_end_in_the_schedule_zone():
    assert R.window(7, HOURLY, NOW) == {"start": "2026-03-03", "end": "2026-03-11"}
    # 23:30 UTC is already the next day in Tokyo.
    assert R.window(7, {**HOURLY, "tz": "Asia/Tokyo"}, NOW) == {"start": "2026-03-04", "end": "2026-03-12"}
    assert R.window(None, HOURLY, NOW) is None and R.window_values(0) == {}


def test_clean_window():
    assert R.clean_window(None) is None and R.clean_window("90") == 90
    for bad in ("x", -1, R.MAX_WINDOW_DAYS + 1):
        with pytest.raises(R.RefreshSettingsError):
            R.clean_window(bad)


def test_widget_sql_reads_the_window_and_a_dashboard_parameter_wins():
    chart = SimpleNamespace(data_source_id="s1", chart_options={
        "sample_sql": "SELECT d, SUM(v) FROM t WHERE 1=1 [[ AND d >= {{window_start}} AND d < {{window_end}} ]] GROUP BY d"})
    windows = {"s1": _row(window_days=7)}
    ran = with_parameters(chart, {}, None, windows=windows).chart_options["sample_sql"]
    assert "d >= '2026-" in ran and "{{" not in ran

    # Without a window the optional part drops out, so the widget still runs.
    plain = with_parameters(chart, {}, None, windows={}).chart_options["sample_sql"]
    assert "window" not in plain and "[[" not in plain

    config = {"parameters": [{"id": "window_start", "type": "date", "default": "2020-01-01"}]}
    assert "'2020-01-01'" in P.sql_for(chart.chart_options, config, extra={"window_start": ["2026-01-01"],
                                                                          "window_end": ["2026-02-01"]})


def test_stale_when_failed_or_well_behind_only_for_a_running_schedule():
    assert not R.is_stale(_row(), NOW)
    assert R.is_stale(_row(last_success_at=NOW - timedelta(hours=3)), NOW)
    assert R.is_stale(_row(status="failed"), NOW)
    assert not R.is_stale(_row(rule=None, status="failed"), NOW)  # refreshed by hand: no promise to keep
    assert not R.is_stale(_row(enabled=False, status="failed"), NOW)
    assert not R.is_stale(_row(last_success_at=None, status="idle"), NOW)
    assert not R.is_stale(None, NOW)


def test_serialize_without_settings_and_with():
    empty = R.serialize(None, "s1")
    assert empty["enabled"] is False and empty["rule"] is None and empty["stale"] is False
    info = R.serialize(_row(next_run_at=NOW + timedelta(minutes=30)), "s1", NOW)
    assert info["window"] == {"start": "2026-02-08", "end": "2026-03-11"} and info["next_run_at"]
    assert R.serialize(_row(enabled=False, next_run_at=NOW), "s1", NOW)["next_run_at"] is None


def test_cached_widget_data_changes_after_a_refresh():
    chart = SimpleNamespace(id="c1", updated_at=None, chart_type="bar", data_source_id="s1")
    key = lambda stamp: build_chart_data_cache_key(dashboard_id="d1", chart=chart, chart_query={}, identity=None,  # noqa: E731
                                                   row_cap=None, narrow_only=False, refreshed=stamp)
    assert key(None) == key(None) and key("2026-03-10T22:00:00+00:00") != key("2026-03-10T23:00:00+00:00")


class _Result:
    def __init__(self, value):
        self.value = value

    def scalars(self):
        return self

    def first(self):
        return self.value


class _DB:
    """Enough of a session for run(): one source and its refresh row, kept across sessions."""

    def __init__(self, store):
        self.store = store

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, stmt):
        entity = stmt.column_descriptions[0]["entity"]
        return _Result(self.store["source"] if entity is DataSource else self.store.get("row"))

    def add(self, row):
        self.store["row"] = row

    async def commit(self):
        self.store["commits"] = self.store.get("commits", 0) + 1


@pytest.fixture
def store(monkeypatch):
    import src.db.session as session

    data = {"source": DataSource(id="s1", name="Sales DB", organization_id="00000000-0000-0000-0000-000000000001",
                                 is_active=True)}
    monkeypatch.setattr(session, "async_session", lambda: _DB(data))
    sent = []

    async def tell(org, source_id, name, reason, owner, now):
        sent.append((org, source_id, name, reason, now.date().isoformat()))

    monkeypatch.setattr(R, "_tell_failure", tell)
    data["sent"] = sent
    return data


@pytest.mark.asyncio
async def test_a_run_records_success_and_resets_failures(store):
    store["row"] = _row(failures=2, status="failed", last_success_at=None)

    async def steps(source_id):
        return {"structure_changed": False, "views_refreshed": 1, "dashboards": 3}

    out = await R.run("s1", now=NOW, steps=steps)
    row = store["row"]
    assert out["success"] and out["dashboards"] == 3
    assert (row.status, row.failures, row.last_success_at) == ("ok", 0, NOW)
    assert store["sent"] == []


@pytest.mark.asyncio
async def test_a_failed_run_keeps_the_last_good_time_and_tells_the_admins_in_plain_words(store):
    store["row"] = _row(last_success_at=NOW - timedelta(days=1))

    async def steps(source_id):
        raise RuntimeError("structure")

    out = await R.run("s1", now=NOW, steps=steps)
    row = store["row"]
    assert not out["success"] and out["reason"] == R.STEP_WORDS["structure"]
    assert (row.status, row.failures, row.last_success_at) == ("failed", 1, NOW - timedelta(days=1))
    assert store["sent"] == [("00000000-0000-0000-0000-000000000001", "s1", "Sales DB", R.STEP_WORDS["structure"],
                              "2026-03-10")]

    async def boom(source_id):
        raise ValueError("password authentication failed for user x")  # never shown to people

    out = await R.run("s1", now=NOW, steps=boom)
    assert out["reason"] == R.STEP_WORDS["other"] and store["row"].failures == 2


@pytest.mark.asyncio
async def test_no_notice_when_turned_off(store):
    store["row"] = _row(notify=False)

    async def steps(source_id):
        raise RuntimeError("views")

    await R.run("s1", now=NOW, steps=steps)
    assert store["sent"] == [] and store["row"].status == "failed"
