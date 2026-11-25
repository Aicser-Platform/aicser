"""A query is refused for what it does, not for words inside its text values."""

import pytest

from src.modules.data.services.multi_engine_query_service import _outside_literals, check_sql_read_only_safety

OK = [
    "SELECT 'Restructure and call; execute the plan' AS step, 1 AS n",
    "SELECT name FROM t WHERE note = 'please delete or drop this'",
    "SELECT 'it''s a copy program' AS a, \"copy\" FROM t",
]
NO = [
    "DROP TABLE t",
    "SELECT 1; DROP TABLE t",
    "SELECT pg_read_file('/etc/passwd')",
    "SELECT '\\'' ; DROP TABLE t -- '",
    "SELECT 'a' -- '\n; DELETE FROM t --'",
    "SELECT $$ ' $$ ; DROP TABLE t -- '",
    "SELECT /* ' */ 1 ; DROP TABLE t /* ' */",
    "SELECT \"'\" ; DROP TABLE t ; SELECT \"'\"",
    "WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x",
]


@pytest.mark.parametrize("sql", OK)
def test_words_in_values_are_fine(sql):
    assert check_sql_read_only_safety(sql) is None


@pytest.mark.parametrize("sql", NO)
def test_commands_are_not_hidden_by_quotes(sql):
    assert check_sql_read_only_safety(sql)


def test_unsure_quoting_is_checked_whole():
    for sql in ("SELECT 'a\\'b drop'", "SELECT 1 -- drop", "SELECT $x$ drop $x$", "SELECT `drop`"):
        assert _outside_literals(sql) == sql
    assert "drop" not in _outside_literals("SELECT 'drop' AS a")
    assert "drop" in _outside_literals("SELECT 'a' AS \"drop\"")
