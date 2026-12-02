"""The Catalog list: filters, facets and pages are worked out over everything found, not a first slice."""
from ee.modules.catalog.assets import refine


def _items(n):
    return [{"type": "table" if i % 2 else "dashboard", "id": str(i), "name": f"Item {i:03d}", "context": "Sales DB" if i % 2 else None,
             "owner": "ana" if i % 3 == 0 else "bo", "domain": "Finance" if i < 10 else None, "certified": i % 5 == 0,
             "meta": {"open_incidents": 1 if i == 7 else 0}, "updated_at": f"2026-11-{(i % 28) + 1:02d}"} for i in range(n)]


def test_pages_cover_everything_found():
    items = _items(450)
    first = refine(items, limit=50)
    assert first["total"] == 450 and len(first["items"]) == 50 and first["next_offset"] == 50
    last = refine(items, offset=400, limit=50)
    assert len(last["items"]) == 50 and last["next_offset"] is None


def test_filters_apply_to_all_items_and_facets_stay_whole():
    items = _items(450)
    out = refine(items, types=["table"], owners=["ana"], limit=200)
    assert out["total"] == len([i for i in items if i["type"] == "table" and i["owner"] == "ana"])
    assert dict(map(tuple, out["facets"]["owners"])) == {"ana": 150, "bo": 300}
    assert refine(items, attention=True)["total"] == 1
    assert refine(items, connections=["Sales DB"])["total"] == 225


def test_sorts():
    items = _items(30)
    assert refine(items, sort="name", limit=3)["items"][0]["name"] == "Item 000"
    assert refine(items, sort="recent", limit=1)["items"][0]["updated_at"] == "2026-11-28"
