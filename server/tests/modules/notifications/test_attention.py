"""One rule for everything said unasked: new or nothing, what matters goes through, their hours, their choice."""

from datetime import datetime, timedelta, timezone

from src.modules.notifications.attention import decide, fingerprint, in_quiet_hours, record
from src.modules.notifications import attention as A

NOW = datetime(2026, 12, 31, 3, 0, tzinfo=timezone.utc)
DAY = datetime(2026, 12, 31, 10, 0)  # their own clock
NIGHT = datetime(2026, 12, 31, 23, 0)


def test_the_same_thing_is_not_said_twice_until_it_changes_or_its_time_comes_again():
    fp = fingerprint(["approve the refund"])
    state = record({}, "digest:daily", fp, now=NOW)
    assert decide(state, "digest:daily", fp, now=NOW + timedelta(days=1), local=DAY) == (False, "nothing_new")
    assert decide(state, "digest:daily", fingerprint(["approve the refund", "review Q4"]), now=NOW, local=DAY)[0]
    assert decide(state, "digest:daily", fp, now=NOW + timedelta(days=8), local=DAY, again_after=timedelta(days=7))[0]
    assert fingerprint(["Approve  the refund"]) == fp  # spacing and case aren't news


def test_quiet_hours_hold_back_everything_but_what_matters():
    assert in_quiet_hours(NIGHT) and not in_quiet_hours(DAY)
    assert decide({}, "routine:s1", "x", now=NOW, local=NIGHT) == (False, "quiet_hours")
    assert decide({}, "routine_failed:s1", "failing", value="high", now=NOW, local=NIGHT)[0]
    assert in_quiet_hours(datetime(2026, 1, 1, 13), (12, 14))


def test_suggestions_share_a_small_daily_allowance_and_a_muted_topic_is_never_sent():
    state = {}
    for n in range(2):
        assert decide(state, f"shop_tips:{n}", "t", value="low", now=NOW, local=DAY)[0]
        state = record(state, f"shop_tips:{n}", "t", value="low", now=NOW, local=DAY)
    assert decide(state, "shop_tips:9", "t", value="low", now=NOW, local=DAY) == (False, "enough_today")
    assert decide(state, "shop_tips:9", "t", value="low", now=NOW, local=DAY + timedelta(days=1))[0]
    assert decide({}, "shop_tips:1", "t", value="high", now=NOW, local=DAY, muted=["shop_tips"]) == (False, "muted")


def test_every_note_sent_unasked_says_why_and_where_to_get_fewer():
    line = A.why_line("digest", "https://app.example.com/")
    assert line.startswith("You get this because the morning summary of your work is on.")
    assert line.endswith("Fewer like this: https://app.example.com/settings/notifications")
    assert all(A.WHY.get(k) for k in A.MUTABLE)  # each kind a person can turn off has its reason
    assert A.why_line("routine").endswith("Settings › Notifications")
