"""Plan caps for business apps: included max_apps, record caps, and extra_apps add-on."""

from ee.modules.pricing.plans import (
    ADDONS,
    EXTRA_APP_PRICES,
    PLAN_CONFIGS,
    addon_quantity,
    effective_max_apps,
    get_plan_limits,
)


def test_app_limits_per_tier():
    assert PLAN_CONFIGS["free"]["max_apps"] == 1
    assert PLAN_CONFIGS["pro"]["max_apps"] == 5
    assert PLAN_CONFIGS["team"]["max_apps"] == 25
    assert PLAN_CONFIGS["enterprise"]["max_apps"] == -1

    assert PLAN_CONFIGS["free"]["max_app_records"] == 10_000
    assert PLAN_CONFIGS["pro"]["max_app_records"] == 100_000
    assert PLAN_CONFIGS["team"]["max_app_records"] == 1_000_000
    assert PLAN_CONFIGS["enterprise"]["max_app_records"] == -1


def test_additional_app_price_and_addon():
    assert PLAN_CONFIGS["free"]["additional_app_price"] == 0
    assert PLAN_CONFIGS["pro"]["additional_app_price"] == EXTRA_APP_PRICES["monthly"]
    assert PLAN_CONFIGS["team"]["additional_app_price"] == EXTRA_APP_PRICES["monthly"]
    assert PLAN_CONFIGS["enterprise"]["additional_app_price"] == 0

    spec = ADDONS["extra_apps"]
    assert spec["min_plan"] == "pro"
    assert spec["unit"] == "app"
    assert spec["price_monthly"] == EXTRA_APP_PRICES["monthly"]
    assert spec["price_yearly"] == EXTRA_APP_PRICES["yearly"]


def test_get_plan_limits_includes_apps():
    for slug in ("free", "pro", "team", "enterprise"):
        limits = get_plan_limits(slug)
        assert "max_apps" in limits
        assert "max_app_records" in limits
        assert "additional_app_price" in limits
        assert limits["max_apps"] == PLAN_CONFIGS[slug]["max_apps"]


def test_addon_quantity_and_effective_max_apps():
    assert addon_quantity(None, "extra_apps") == 0
    assert addon_quantity({}, "extra_apps") == 0
    assert addon_quantity({"extra_apps": 3}, "extra_apps") == 3
    assert addon_quantity({"extra_apps": True}, "extra_apps") == 1
    assert addon_quantity({"extra_apps": "2"}, "extra_apps") == 2

    assert effective_max_apps("free") == 1
    assert effective_max_apps("free", {"extra_apps": 5}) == 1  # Free cannot buy extras
    assert effective_max_apps("pro") == 5
    assert effective_max_apps("pro", {"extra_apps": 2}) == 7
    assert effective_max_apps("team", {"extra_apps": 10}) == 35
    assert effective_max_apps("enterprise", {"extra_apps": 99}) == -1


def test_every_plan_declares_app_keys():
    required = {"max_apps", "max_app_records", "additional_app_price"}
    for slug, config in PLAN_CONFIGS.items():
        missing = required - set(config.keys())
        assert not missing, f"Plan '{slug}' is missing app limit keys: {missing}"
