"""One DuckDB connection setup for every engine: old lambdas keep working, a mirror is honoured, bundled installs retry."""

from __future__ import annotations

from src.shared import duckdb_conn, duckdb_extensions


def test_connect_accepts_arrow_lambdas():
    con = duckdb_conn.connect()
    assert con.execute("SELECT list_transform([1, 2, 3], x -> x * 2)").fetchone()[0] == [2, 4, 6]


def test_connect_passes_arguments_through(tmp_path):
    path = str(tmp_path / "t.duckdb")
    duckdb_conn.connect(path).execute("CREATE TABLE t AS SELECT 1 AS a").close()
    con = duckdb_conn.connect(path, read_only=True)
    assert con.execute("SELECT a FROM t").fetchone()[0] == 1


def test_mirror_sets_the_extension_repository(monkeypatch):
    monkeypatch.setenv("DUCKDB_EXTENSION_REPOSITORY", "https://mirror.example.internal/duckdb")
    con = duckdb_conn.connect()
    value = con.execute("SELECT current_setting('custom_extension_repository')").fetchone()[0]
    assert value == "https://mirror.example.internal/duckdb"


def test_a_failing_setting_never_breaks_the_connection(monkeypatch):
    monkeypatch.setattr(duckdb_conn, "_COMPAT", (("SET no_such_setting = 1", "test"),))
    assert duckdb_conn.connect().execute("SELECT 1").fetchone()[0] == 1


class _FlakyConn:
    def __init__(self, fail_times: dict):
        self.fail_times = dict(fail_times)
        self.ran: list[str] = []

    def execute(self, sql, *args):
        self.ran.append(sql)
        name = sql.split()[1]
        if self.fail_times.get(name, 0) > 0:
            self.fail_times[name] -= 1
            raise OSError("network down")
        return self

    def close(self):
        pass


def test_install_bundled_retries_then_reports_only_what_failed(monkeypatch):
    fake = _FlakyConn({"spatial": 1, "h3": 5})
    monkeypatch.setattr(duckdb_conn, "connect", lambda *a, **k: fake)
    failed = duckdb_extensions.install_bundled(("spatial", "h3", "avro"), attempts=3, wait=0)
    assert failed == ["h3"]
    assert fake.ran.count("INSTALL spatial") == 2
    assert fake.ran.count("INSTALL h3 FROM community") == 3
    assert fake.ran.count("INSTALL avro") == 1
