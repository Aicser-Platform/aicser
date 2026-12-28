"""A join is checked before it is kept: names, match rate, repeats."""
import asyncio

import duckdb

from src.modules.data.services import join_check as J


def test_names_that_refer_to_different_things_are_flagged():
    assert not J.names_agree("banking.accounts", "account_id", "banking.customers", "customer_id")
    assert J.names_agree("banking.accounts", "customer_id", "banking.customers", "customer_id")
    assert J.names_agree("orders", "customer_id", "customers", "id")
    assert J.names_agree("customers", "id", "orders", "customer_id")


def test_the_banking_sample_bad_join_reads_as_wrong(monkeypatch):
    con = duckdb.connect()
    con.execute("CREATE TABLE accounts AS SELECT range + 1 AS account_id, (range % 40) + 1 AS customer_id FROM range(80)")
    con.execute("CREATE TABLE customers AS SELECT range + 1 AS customer_id FROM range(40)")
    con.execute("CREATE TABLE txns AS SELECT (range % 5) + 1 AS branch_id FROM range(20)")

    async def run_sql(caller, source, sql, max_rows=None):
        cur = con.execute(sql)
        cols = [d[0] for d in cur.description]
        return {"columns": cols, "rows": [dict(zip(cols, r)) for r in cur.fetchall()]}

    import src.modules.data.services.governed_sql as G
    monkeypatch.setattr(G, "run_sql", run_sql)
    bad = asyncio.run(J.check_join(None, {}, "accounts", "account_id", "customers", "customer_id"))
    assert bad["match_rate"] == 0.5 and bad["to_unique"] is True and not bad["names_agree"]
    assert bad["warnings"][0].startswith("accounts.account_id and customers.customer_id name different things")
    assert "Only 50% of accounts.account_id values" in bad["warnings"][1]
    good = asyncio.run(J.check_join(None, {}, "accounts", "customer_id", "customers", "customer_id"))
    assert good["match_rate"] == 1.0 and good["warnings"] == []
    many = asyncio.run(J.check_join(None, {}, "customers", "customer_id", "accounts", "customer_id"))
    assert "repeats values" in many["warnings"][-1]
