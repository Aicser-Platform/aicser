"""Several data sources asked together: one set of tables, each read from its own source as the person asking."""

import uuid
from contextlib import nullcontext
from datetime import date
from types import SimpleNamespace

import duckdb
import pytest

from src.modules.data.services import linked_sources as L

BORROWERS, LOANS, CODES, WAREHOUSE = "s-brw", "s-agr", "s-cod", "s-pg"


def _col(name, kind="VARCHAR"):
    return {"name": name, "type": kind}


def _sources():
    """Three uploads (one flat table each) and a database with two tables."""
    return {
        BORROWERS: {
            "id": BORROWERS,
            "name": "T01_BORROWER.csv",
            "type": "file",
            "format": "csv",
            "row_count": 3,
            "schema": {
                "columns": [_col("BRW_ID", "BIGINT"), _col("PROVINCE")],
                "business_metadata": {
                    "column_roles": {"BRW_ID": "id"},
                    "personal_columns": ["PROVINCE"],
                },
            },
        },
        LOANS: {
            "id": LOANS,
            "name": "T03 AGRMT",
            "type": "file",
            "format": "csv",
            "row_count": 4,
            "schema": {
                "columns": [
                    _col("AGR_ID", "BIGINT"),
                    _col("BRW_ID", "BIGINT"),
                    _col("STATUS"),
                    _col("OPEN_DT", "DATE"),
                ]
            },
        },
        WAREHOUSE: {
            "id": WAREHOUSE,
            "name": "Core",
            "type": "database",
            "db_type": "postgresql",
            "schema": {
                "tables": [
                    {
                        "name": "payments",
                        "schema": "bank",
                        "columns": [_col("agr_id", "integer"), _col("paid", "numeric")],
                    },
                    {
                        "name": "T03_AGRMT",
                        "schema": "bank",
                        "columns": [_col("x", "integer")],
                    },
                ]
            },
        },
    }


@pytest.fixture
def ask(monkeypatch):
    """Run SQL on the linked set with each member's data in its own DuckDB, noting what each member was asked."""
    sources = _sources()
    data = {sid: duckdb.connect() for sid in sources}
    data[BORROWERS].execute(
        "CREATE TABLE data AS SELECT * FROM (VALUES (1,'Kandal'),(2,'Takeo'),(3,'Kandal')) t(\"BRW_ID\",\"PROVINCE\")"
    )
    data[LOANS].execute(
        "CREATE TABLE data AS SELECT * FROM (VALUES (10,1,'A','2026-01-05'),(11,2,'W','2026-02-01'),(12,3,'W','2026-03-01'),"
        '(13,9,\'C\',NULL)) t("AGR_ID","BRW_ID","STATUS","OPEN_DT")'
    )
    data[WAREHOUSE].execute(
        "CREATE SCHEMA bank; CREATE TABLE bank.payments AS SELECT * FROM (VALUES (11,'5.50'),(12,'7.25')) t(agr_id, paid)"
    )
    asked, answer = [], {}

    class Service:
        async def execute_query(self, sql, source, identity=None, max_rows=None, **_):
            asked.append((source["id"], sql, identity, max_rows))
            if source["id"] in answer:
                return answer[source["id"]]
            got = data[source["id"]].execute(sql)
            cols = [d[0] for d in got.description]
            rows = [dict(zip(cols, r)) for r in got.fetchall()]
            return {
                "success": True,
                "data": rows,
                "columns": cols,
                "row_count": len(rows),
            }

    from src.modules.data.services import data_connectivity_service, query_routing

    async def get(self, sid):
        return sources.get(sid)

    async def as_is(source):
        return source

    monkeypatch.setattr(
        data_connectivity_service.DataConnectivityService, "get_data_source_by_id", get
    )
    monkeypatch.setattr(query_routing, "resolve_query_source", as_is)
    linked = {
        "id": "linked",
        "type": "file",
        "format": "linked",
        "schema": L.merged_schema(list(sources.values())),
    }

    async def run(sql, **kw):
        asked.clear()
        return await L.execute(Service(), sql, linked, "the person", **kw)

    return SimpleNamespace(
        run=run, asked=asked, sources=sources, answer=answer, linked=linked
    )


def test_the_set_lists_every_table_under_its_own_name():
    schema = L.merged_schema(list(_sources().values()))
    assert {
        n: (m["source"], m["table"], m.get("schema"))
        for n, m in schema["linked_tables"].items()
    } == {
        "T01_BORROWER": (BORROWERS, "data", None),
        "T03_AGRMT": (LOANS, "data", None),
        "payments": (WAREHOUSE, "payments", "bank"),
        "Core_T03_AGRMT": (
            WAREHOUSE,
            "T03_AGRMT",
            "bank",
        ),  # the name was taken: its source tells them apart
    }
    # What people wrote about a column stays with it, and personal data stays marked
    assert schema["business_metadata"]["column_roles"] == {"T01_BORROWER.BRW_ID": "id"}
    assert schema["business_metadata"]["personal_columns"] == ["T01_BORROWER.PROVINCE"]


def test_table_names_are_safe_and_never_repeat():
    taken = set()
    names = [
        L.table_name(n, taken)
        for n in (
            "loans",
            "LOANS",
            "កម្ចី",
            "ឥណទាន",
            'a"; DROP TABLE x',
            "data",
            "2026 fx",
        )
    ]
    assert names == [
        "loans",
        "LOANS_2",
        "table",
        "table_2",
        "a_DROP_TABLE_x",
        "t_data",
        "t_2026_fx",
    ]


@pytest.mark.asyncio
async def test_a_question_joins_files_and_a_database(ask):
    out = await ask.run(
        'SELECT b."PROVINCE", SUM(p.paid) AS paid FROM "T01_BORROWER" b JOIN "T03_AGRMT" a ON a."BRW_ID" = b."BRW_ID" '
        'JOIN payments p ON p.agr_id = a."AGR_ID" WHERE a."STATUS" = \'W\' GROUP BY 1 ORDER BY 1'
    )
    assert out["success"], out
    assert out["data"] == [
        {"PROVINCE": "Kandal", "paid": 7.25},
        {"PROVINCE": "Takeo", "paid": 5.5},
    ]
    assert {a[0] for a in ask.asked} == {BORROWERS, LOANS, WAREHOUSE}
    assert {a[2] for a in ask.asked} == {
        "the person"
    }  # every source applies its own rules to who asks
    assert not any(
        "OPEN_DT" in a[1] for a in ask.asked
    )  # only the columns the query names leave a source


@pytest.mark.asyncio
async def test_dates_stored_as_text_are_dates_in_the_set(ask):
    out = await ask.run(
        'SELECT MAX(a."OPEN_DT") AS d FROM "T03_AGRMT" a JOIN "T01_BORROWER" b USING ("BRW_ID")'
    )
    assert out["data"] == [{"d": date(2026, 3, 1)}]


@pytest.mark.asyncio
async def test_a_question_on_one_source_runs_there(ask):
    out = await ask.run(
        'SELECT "T03_AGRMT"."STATUS", COUNT(*) AS n FROM "T03_AGRMT" GROUP BY 1 ORDER BY 1'
    )
    assert out["data"] == [
        {"STATUS": "A", "n": 1},
        {"STATUS": "C", "n": 1},
        {"STATUS": "W", "n": 2},
    ]
    assert len(ask.asked) == 1 and "GROUP BY" in ask.asked[0][1]


@pytest.mark.parametrize(
    "sql,words",
    [
        ("DELETE FROM payments", "Read-only"),
        ("SELECT * FROM read_csv('/etc/passwd')", "Read-only"),
        ('SELECT * FROM "T03_AGRMT", secrets', "secrets is not in the chosen data"),
    ],
)
@pytest.mark.asyncio
async def test_a_query_stays_inside_the_set(ask, sql, words):
    out = await ask.run(sql)
    assert not out["success"] and words in out["error"] and not ask.asked


@pytest.mark.asyncio
async def test_a_table_too_large_to_read_whole_is_an_error_not_part_of_an_answer(ask):
    both = 'SELECT COUNT(*) FROM "T03_AGRMT" JOIN "T01_BORROWER" USING ("BRW_ID")'
    ask.answer[LOANS] = {
        "success": True,
        "data": [],
        "columns": ["BRW_ID"],
        "row_cap": 1_000_000,
    }
    out = await ask.run(both)
    assert not out["success"] and "more than 1,000,000 rows" in out["error"]
    ask.answer[LOANS] = {
        "success": False,
        "error": "This source needs a signed-in person.",
    }
    out = await ask.run(both)
    assert not out["success"] and "needs a signed-in person" in out["error"]
    del ask.sources[LOANS]
    out = await ask.run(both)
    assert not out["success"] and "was removed" in out["error"]


@pytest.mark.asyncio
async def test_only_someone_who_may_read_every_member_may_read_the_set(
    ask, monkeypatch
):
    from src.modules.data.services import data_source_access_service as A

    owner, other = str(uuid.uuid4()), str(uuid.uuid4())
    rows = {
        sid: SimpleNamespace(
            id=sid, format="csv", user_id=owner if sid != LOANS else other
        )
        for sid in ask.sources
    }
    rows["linked"] = SimpleNamespace(
        id="linked", format="linked", schema=ask.linked["schema"], user_id=owner
    )

    async def get(sid, session=None):
        return rows.get(sid)

    monkeypatch.setattr(A.DataSourceAccessService, "get_data_source", staticmethod(get))
    monkeypatch.setattr(A, "is_ee_enabled", lambda: False)
    monkeypatch.setattr(A, "async_session", lambda: nullcontext())

    async def may(permission):
        return await A.DataSourceAccessService.can_access(
            owner, "linked", permission, session=object()
        )

    assert not await may(A.DATA_SOURCE_PERMISSION_QUERY)
    rows[LOANS].user_id = owner
    assert await may(A.DATA_SOURCE_PERMISSION_QUERY)
    assert not await may("edit")
    del rows[LOANS]
    assert not await may(A.DATA_SOURCE_PERMISSION_QUERY)


def test_joins_come_from_the_values_when_names_say_nothing():
    from src.modules.data.understanding import facts

    tables = [
        {"name": "T02_LENDER", "columns": [{"name": "SRC_ORG"}, {"name": "STATUS"}]},
        {
            "name": "T03_AGRMT",
            "columns": [{"name": "SRC_ORG"}, {"name": "CCY"}, {"name": "STATUS"}],
        },
        {"name": "T07_FX", "columns": [{"name": "CCY"}, {"name": "RATE"}]},
    ]
    found = facts.key_joins(
        tables, ["T02_LENDER.SRC_ORG", "T07_FX.CCY", "T02_LENDER.STATUS"]
    )
    assert {(j["from_table"], j["from_column"], j["to_table"]) for j in found} == {
        ("T03_AGRMT", "SRC_ORG", "T02_LENDER"),
        ("T03_AGRMT", "CCY", "T07_FX"),
    }


def test_a_join_that_counts_rows_twice_is_kept_off_when_the_owner_is_known():
    from src.modules.data.understanding import facts

    joins = [
        {"id": "1", "from": "POS.AGR_ID", "to": "AGRMT.AGR_ID", "to_unique": True},
        {"id": "2", "from": "PARTY.AGR_ID", "to": "AGRMT.AGR_ID", "to_unique": True},
        {"id": "3", "from": "POS.AGR_ID", "to": "PARTY.AGR_ID", "to_unique": False},
        {"id": "4", "from": "X.K", "to": "Y.K", "to_unique": False},
    ]
    assert [j["id"] for j in facts.multiplying_joins(joins)] == ["3"]
