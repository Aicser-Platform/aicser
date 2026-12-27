"""SQL the platform writes once is right on every engine it reads, warehouses and the lakehouse included."""

import pytest

from src.modules.data.services import sql_engines as E

PROFILE = 'SELECT COUNT(*) AS n, COUNT(DISTINCT "STATUS") AS d0 FROM (SELECT "STATUS" FROM "loans"."T03_AGRMT" LIMIT 200000) s'


@pytest.mark.parametrize("source,dialect", [
    ({"type": "database", "db_type": "postgresql"}, "postgres"),
    ({"type": "snowflake"}, "snowflake"),
    ({"type": "database", "connection_config": {"type": "bigquery"}}, "bigquery"),
    ({"type": "databricks"}, "databricks"),
    ({"type": "database", "db_type": "azure_synapse"}, "tsql"),
    ({"type": "database", "db_type": "fabric"}, "tsql"),
    ({"type": "athena"}, "athena"),
    ({"type": "starburst"}, "trino"),
    ({"type": "lakehouse_iceberg", "db_type": "postgresql"}, "duckdb"),  # read with DuckDB, not the origin
    ({"type": "warehouse"}, "duckdb"),
    ({"type": "google_sheets"}, "duckdb"),
    ({"type": "mongodb"}, None),
])
def test_each_source_has_its_dialect(source, dialect):
    assert E.dialect_of(source) == dialect


@pytest.mark.parametrize("db_type,quote", [("mysql", "`"), ("bigquery", "`"), ("databricks", "`"), ("starrocks", "`")])
def test_engines_that_read_double_quotes_as_text_get_backticks(db_type, quote):
    out = E.for_engine(PROFILE, {"db_type": db_type})
    assert '"' not in out and f"{quote}STATUS{quote}" in out and "LIMIT 200000" in out


def test_sql_server_and_synapse_get_top():
    for db_type in ("sqlserver", "azure_synapse"):
        out = E.for_engine(PROFILE, {"db_type": db_type})
        assert "TOP 200000" in out and "LIMIT" not in out


@pytest.mark.parametrize("source", [{"db_type": "postgresql"}, {"db_type": "snowflake"}, {"db_type": "redshift"},
                                    {"db_type": "clickhouse"}, {"db_type": "trino"}, {"type": "lakehouse_iceberg"},
                                    {"db_type": "oracle"}, {}])
def test_engines_that_read_ansi_get_it_unchanged(source):
    assert E.for_engine(PROFILE, source) == PROFILE


def test_parse_tries_the_engine_dialect_first():
    assert E.parse("SELECT `a b` FROM `proj.ds.t`", "bigquery") is not None
    assert E.parse("not sql at all (((", "postgres") is None
