"""A batch run shows its answers next to the button: a summary and the rows to look at first."""

import pandas as pd
import pyarrow as pa

from src.modules.mlops.service import PREVIEW_ROWS, score_results


def test_classes_are_counted_and_the_riskiest_rows_come_first():
    df = pd.DataFrame({"customer": [f"c{i}" for i in range(80)],
                       "signup": pd.date_range("2026-01-01", periods=80),
                       "predicted_churn": ["yes" if i % 4 == 0 else "no" for i in range(80)],
                       "predicted_churn_score": [i / 100 for i in range(80)]})
    out = score_results(pa.Table.from_pandas(df), "predicted_churn")
    assert out["rows"] == 80 and out["order"] == "predicted_churn_score"
    assert out["answer_columns"] == ["predicted_churn", "predicted_churn_score"]
    assert {c["value"]: c["rows"] for c in out["summary"]["classes"]} == {"no": 60, "yes": 20}
    assert len(out["preview"]) == PREVIEW_ROWS
    first = out["preview"][0]
    assert list(first)[:2] == ["predicted_churn", "predicted_churn_score"] and first["customer"] == "c79"
    assert isinstance(first["signup"], str)  # dates as text


def test_numbers_are_summarised_and_sorted_largest_first():
    df = pd.DataFrame({"store": ["a", "b", "c"], "predicted_sales": [10.0, None, 30.0]})
    out = score_results(pa.Table.from_pandas(df), "predicted_sales")
    assert out["summary"] == {"kind": "number", "min": 10.0, "mean": 20.0, "max": 30.0}
    assert [r["store"] for r in out["preview"]] == ["c", "a", "b"] and out["preview"][2]["predicted_sales"] is None


def test_an_empty_run():
    out = score_results(pa.table({"x": []}), "predicted_y")
    assert out["rows"] == 0 and out["preview"] == [] and out["summary"] is None
