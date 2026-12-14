"""Plan caps for employee-built assistants: included counts, per person, extra AI seats, and the add-on."""

from ee.modules.pricing.plans import (
    ADDONS,
    ASSISTANTS_PER_EXTRA_AI_SEAT,
    EXTRA_ASSISTANT_PRICES,
    PLAN_CONFIGS,
    effective_max_assistants,
    get_plan_limits,
    max_assistants_per_user,
)


def test_assistant_limits_per_tier():
    assert PLAN_CONFIGS["free"]["max_assistants"] == 1
    assert PLAN_CONFIGS["pro"]["max_assistants"] == 10
    assert PLAN_CONFIGS["team"]["max_assistants"] == 50
    assert PLAN_CONFIGS["enterprise"]["max_assistants"] == -1

    assert PLAN_CONFIGS["free"]["max_assistants_per_user"] == 1
    assert PLAN_CONFIGS["pro"]["max_assistants_per_user"] == 10
    assert PLAN_CONFIGS["team"]["max_assistants_per_user"] == 15
    assert PLAN_CONFIGS["enterprise"]["max_assistants_per_user"] == -1

    assert max_assistants_per_user("free") == 1
    assert max_assistants_per_user("pro") == 10
    assert max_assistants_per_user("team") == 15
    assert max_assistants_per_user("enterprise") == -1


def test_extra_assistant_addon():
    assert PLAN_CONFIGS["free"]["additional_assistant_price"] == 0
    assert PLAN_CONFIGS["pro"]["additional_assistant_price"] == EXTRA_ASSISTANT_PRICES["monthly"]
    assert PLAN_CONFIGS["team"]["additional_assistant_price"] == EXTRA_ASSISTANT_PRICES["monthly"]
    assert PLAN_CONFIGS["enterprise"]["additional_assistant_price"] == 0

    spec = ADDONS["extra_assistants"]
    assert spec["min_plan"] == "pro"
    assert spec["unit"] == "assistant"
    assert spec["price_monthly"] == 5.0
    assert spec["price_yearly"] == 50.0


def test_effective_max_assistants_includes_addon_and_extra_ai_seats():
    assert effective_max_assistants("free") == 1
    assert effective_max_assistants("free", {"extra_assistants": 5}) == 1
    assert effective_max_assistants("pro") == 10
    assert effective_max_assistants("pro", {"extra_assistants": 2}) == 12
    assert effective_max_assistants("pro", {"extra_assistants": 2}, extra_ai_seats=3) == 12
    assert effective_max_assistants("team") == 50
    assert effective_max_assistants("team", {"extra_assistants": 4}) == 54
    assert effective_max_assistants("team", extra_ai_seats=2) == 50 + 2 * ASSISTANTS_PER_EXTRA_AI_SEAT
    assert effective_max_assistants("team", {"extra_assistants": 1}, extra_ai_seats=2) == 71
    assert effective_max_assistants("enterprise", {"extra_assistants": 99}, extra_ai_seats=9) == -1
    assert effective_max_assistants("sandbox", {"extra_assistants": 5}, extra_ai_seats=4) == 1
    assert effective_max_assistants("shop") == 3


def test_get_plan_limits_includes_assistants():
    for slug in ("free", "pro", "team", "enterprise"):
        limits = get_plan_limits(slug)
        assert limits["max_assistants"] == PLAN_CONFIGS[slug]["max_assistants"]
        assert limits["max_assistants_per_user"] == PLAN_CONFIGS[slug]["max_assistants_per_user"]


def test_every_plan_declares_assistant_keys():
    required = {"max_assistants", "max_assistants_per_user", "additional_assistant_price", "assistants_per_extra_ai_seat"}
    for slug, config in PLAN_CONFIGS.items():
        missing = required - set(config.keys())
        assert not missing, f"Plan '{slug}' is missing assistant limit keys: {missing}"
