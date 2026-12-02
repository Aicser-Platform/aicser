"""Driver analysis: the change adds up, the path follows what explains most, ratios split into
rate and mix."""

import duckdb
import numpy as np
import pandas as pd

from ee.modules.ai import drivers as D


def _sales():
    rng = np.random.default_rng(1)
    rows = []
    for week, start in (("base", "2026-10-05"), ("cur", "2026-10-12")):
        for region in ("North", "South", "Central"):
            for channel in ("MT", "GT"):
                for sku in ("MILO 180ml", "MILO 1kg", "MILO 3in1"):
                    units = 100 + rng.normal(0, 2)
                    # This week the South general trade lost most of its 1kg sales.
                    if week == "cur" and region == "South" and channel == "GT" and sku == "MILO 1kg":
                        units -= 80
                    rows.append({"day": start, "region": region, "channel": channel, "sku": sku, "units": units,
                                 "stores": 70.0 if (week == "cur" and region == "North") else 50.0})
    return pd.DataFrame(rows)


def _frame(df, dims, denominator=None):
    con = duckdb.connect()
    con.register("sales", df)
    sql = D.build_sql("sales", "day", "units", dims, ["2026-10-12", "2026-10-18"], ["2026-10-05", "2026-10-11"], denominator)
    return con.execute(sql).df(), sql


def test_the_path_finds_where_sales_were_lost():
    frame, sql = _frame(_sales(), ["region", "channel", "sku"])
    out = D.decompose(frame, ["region", "channel", "sku"])
    assert out["total"]["change"] < -60
    path = [(lvl["dimension"], lvl["members"][0]["value"]) for lvl in out["path"]]
    assert ("region", "South") in path and ("sku", "MILO 1kg") in path and ("channel", "GT") in path
    first = out["path"][0]
    full = D._members(frame, first["dimension"], False, first["change"])
    assert abs(float(full["change"].sum()) - first["change"]) < 1e-6  # additive: the parts add up
    assert "BETWEEN DATE '2026-10-12'" in sql


def test_a_ratio_splits_into_rate_and_mix():
    frame, _ = _frame(_sales(), ["region"], denominator="stores")
    out = D.decompose(frame, ["region"], ratio=True)
    level = out["path"][0]
    assert abs(sum(m["rate_effect"] + m["mix_effect"] for m in level["members"]) - out["total"]["change"]) < 1e-9
    north = next(m for m in level["members"] if m["value"] == "North")
    assert abs(north["mix_effect"]) > 0  # North gained stores: its weight in the mix moved


def test_nested_levels_state_their_scope():
    # Tampines sells nothing of the rice cooker this week but plenty of other things: the drill must say the
    # store level is inside the rice cooker, so its 0 is never read as the store's total.
    import pandas as pd
    from ee.modules.ai.drivers import decompose

    frame = pd.DataFrame([
        {"store": "Tampines", "product": "Rice cooker", "cur": 0, "base": 2500},
        {"store": "Tampines", "product": "Kettle", "cur": 900, "base": 900},
        {"store": "Jurong", "product": "Rice cooker", "cur": 800, "base": 900},
        {"store": "Jurong", "product": "Kettle", "cur": 700, "base": 700},
    ])
    path = decompose(frame, ["product", "store"])["path"]
    assert path[0]["within"] == {} and "overall" in path[0]["scope"]
    assert path[1]["dimension"] == "store" and path[1]["within"] == {"product": "Rice cooker"}
    assert "product = Rice cooker" in path[1]["scope"] and "not" in path[1]["scope"]
