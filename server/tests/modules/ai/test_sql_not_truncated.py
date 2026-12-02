import pytest

from ee.modules.ai.utils.sql_cleaner import sql_looks_truncated


@pytest.mark.parametrize("sql", ["SELECT 1 AS test;", "SELECT current_user AS u", "SELECT 'a (b' AS x, 2 AS n UNION ALL SELECT 'c', 3",
                                 "SELECT name FROM t WHERE note = 'Deposits (12 m'"])
def test_complete(sql):
    assert not sql_looks_truncated(sql)


@pytest.mark.parametrize("sql", ["SELECT name, total", "SELECT SUM(x", "SELECT a FROM t WHERE b =", "SELECT 'a FROM t", "SELECT a FROM t GROUP BY a,"])
def test_cut_off(sql):
    assert sql_looks_truncated(sql)
