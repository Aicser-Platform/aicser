"""Uploaded text columns written as ISO dates are stored as dates; ambiguous day orders stay text."""
import pandas as pd

from src.modules.data.services.data_connectivity_service import iso_dates_as_dates


def test_iso_dates_become_dates_and_ambiguous_ones_stay_text():
    df = pd.DataFrame({"date": ["2026-10-01", "2026-11-21", None],
                       "when": ["01/10/2026", "02/10/2026", "03/10/2026"],
                       "item": ["sarong", "scarf", "shirt"]})
    out = iso_dates_as_dates(df)
    assert str(out["date"].dtype).startswith("datetime64")
    assert out["date"].dt.month.tolist()[:2] == [10, 11]
    assert not str(out["when"].dtype).startswith("datetime64") and not str(out["item"].dtype).startswith("datetime64")
