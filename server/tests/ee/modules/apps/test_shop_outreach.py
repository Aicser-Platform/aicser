"""A shop's messages to its customers are each off until the owner turns them on."""
from types import SimpleNamespace

from src.modules.apps import commerce_automation as CA


def test_off_until_turned_on():
    assert CA.outreach(SimpleNamespace(settings=None)) == {"cart_reminders": False, "reorder_nudges": False, "ask_consent": False}
    on = CA.outreach(SimpleNamespace(settings={"outreach": {"reorder_nudges": True, "ask_consent": "yes"}}))
    assert on == {"cart_reminders": False, "reorder_nudges": True, "ask_consent": False}
