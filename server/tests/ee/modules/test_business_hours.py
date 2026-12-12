"""Business hours (organizations/hours.py): weekly spans, closed days, the country's public holidays."""
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest

from src.modules.organizations import hours as H

PP = ZoneInfo("Asia/Phnom_Penh")


def _cal(**kw):
    return {"week": {**H.DEFAULT_WEEK, "sat": [["09:00", "12:00"]]}, "closed": ["2027-03-10"], "holidays": True,
            "timezone": "Asia/Phnom_Penh", **kw}


def test_hours_are_checked_when_saved():
    assert H.clean({"week": {"mon": [["08:00", "12:00"], ["13:00", "17:30"]]}})["week"]["mon"][1] == ["13:00", "17:30"]
    for bad in ({"mon": [["9:00", "17:00"]]}, {"mon": [["17:00", "09:00"]]}, {"mon": [["09:00", "13:00"], ["12:00", "17:00"]]}):
        with pytest.raises(H.HoursError):
            H.clean({"week": bad})
    with pytest.raises(H.HoursError):
        H.clean({"closed": ["not a date"]})


def test_open_closed_and_holidays():
    cal = _cal()
    assert H.within(cal, datetime(2027, 3, 8, 9, 0, tzinfo=PP), datetime(2027, 3, 8, 10, 0, tzinfo=PP))  # a Monday
    assert not H.within(cal, datetime(2027, 3, 8, 16, 30, tzinfo=PP), datetime(2027, 3, 8, 17, 30, tzinfo=PP))  # past closing
    assert not H.within(cal, datetime(2027, 3, 13, 13, 0, tzinfo=PP), datetime(2027, 3, 13, 14, 0, tzinfo=PP))  # Saturday afternoon
    assert H.open_spans(cal, date(2027, 3, 10)) == []  # a closed day
    assert H.open_spans(cal, date(2027, 3, 14)) == []  # Sunday
    days = H.holidays_between("KH", date(2027, 1, 1), date(2027, 1, 1))
    assert "2027-01-01" in days and H.open_spans(cal, date(2027, 1, 1), days) == []
    assert H.open_spans({**cal, "holidays": False}, date(2027, 1, 1), days)  # holidays may stay open


def test_every_country_pack_has_a_holiday_calendar():
    from src.modules.organizations import country_packs as P

    for code in P.COUNTRIES:
        cc = P.merged(code)["holidays"]
        assert H.holidays_between(cc, date(2027, 1, 1), date(2027, 12, 31)), code
