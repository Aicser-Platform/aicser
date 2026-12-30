"""A card subscription whose term is over: its credits and limits end with it, and it doesn't block KHQR."""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import create_engine, Column, DateTime, Integer, String, select
from sqlalchemy.orm import Session, declarative_base

from src.modules.billing.khqr import router as khqr
from src.shared.trial_grant import _in_effect, in_effect_clause

NOW = datetime(2026, 12, 24, 12, tzinfo=timezone.utc)
Base = declarative_base()


class Sub(Base):
    """The columns the rule reads, on SQLite."""

    __tablename__ = "subs"
    id = Column(Integer, primary_key=True)
    status = Column(String)
    provider = Column(String)
    ends_at = Column(DateTime(timezone=True))
    trial_ends_at = Column(DateTime(timezone=True))


def test_the_sql_rule_matches_the_python_rule():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    ends = (
        None,
        NOW + timedelta(days=3),
        NOW - timedelta(days=3),
        NOW - timedelta(days=30),
    )
    cases = [
        (s, p, e)
        for s in ("active", "trialing", "past_due", "canceled")
        for p in ("stripe", "khqr", "internal", None)
        for e in ends
    ]
    with Session(engine) as db:
        for i, (status, provider, end) in enumerate(cases):
            db.add(Sub(id=i, status=status, provider=provider, ends_at=end))
        db.add(
            Sub(
                id=900,
                status="trialing",
                provider="internal",
                trial_ends_at=NOW - timedelta(hours=1),
            )
        )
        db.add(
            Sub(
                id=901,
                status="trialing",
                provider="internal",
                trial_ends_at=NOW + timedelta(hours=1),
            )
        )
        db.flush()
        granted = set(
            db.execute(select(Sub.id).where(in_effect_clause(Sub, NOW))).scalars()
        )
    assert {i for i in granted if i < 900} == {
        i
        for i, (status, provider, end) in enumerate(cases)
        if _in_effect(status, end, provider, NOW)
    }
    assert 900 not in granted and 901 in granted


def _sub(**over):
    row = dict(
        organization_id=uuid.uuid4(),
        provider="stripe",
        provider_subscription_id="sub_1",
        status="active",
        ends_at=datetime.now(timezone.utc) - timedelta(days=30),
        trial_ends_at=None,
        period_starts_at=None,
        provider_metadata={"interval": "month"},
    )
    row.update(over)
    return SimpleNamespace(**row)


class _Live(dict):
    __getattr__ = dict.get


def _live(status, cancel=False):
    now = datetime.now(timezone.utc)
    return _Live(
        id="sub_1",
        status=status,
        cancel_at_period_end=cancel,
        current_period_start=int((now - timedelta(days=5)).timestamp()),
        current_period_end=int((now + timedelta(days=25)).timestamp()),
    )


async def _charging(sub, live=None):
    lookup = AsyncMock(return_value=live)
    with patch.object(khqr.StripeService, "get_subscription", new=lookup):
        return await khqr._card_still_charging(sub, AsyncMock()), lookup


@pytest.mark.asyncio
async def test_running_card_subscription_blocks_khqr():
    ends = datetime.now(timezone.utc) + timedelta(days=5)
    charging, lookup = await _charging(_sub(ends_at=ends))
    assert charging
    lookup.assert_not_awaited()
    # Canceled in Stripe, running out its period: the card isn't charged again.
    charging, _ = await _charging(
        _sub(ends_at=ends, provider_metadata={"cancel_at_period_end": True})
    )
    assert not charging


@pytest.mark.asyncio
async def test_lapsed_card_subscription_does_not_block_khqr():
    assert not (await _charging(_sub(), None))[
        0
    ]  # Stripe off, or the subscription is gone
    ended = _sub()
    assert not (await _charging(ended, _live("canceled")))[0]
    assert ended.status == "canceled"


@pytest.mark.asyncio
async def test_lapsed_row_still_running_in_stripe_is_restored_and_blocks():
    sub = _sub()
    assert (await _charging(sub, _live("active")))[0]
    assert sub.status == "active" and sub.ends_at > datetime.now(timezone.utc)
    assert sub.provider_metadata["interval"] == "month"
