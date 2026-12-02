"""Typed Python signatures for tools (src/core/tool_stubs.py)."""

from src.core.tool_stubs import call_path, stub


def test_stub_reads_like_a_python_signature():
    s = stub("apps__shop_orders", "A shop's open orders.", {"type": "object", "properties": {
        "status": {"type": "string", "enum": ["New", "Ready"], "description": "Only these"},
        "limit": {"type": "integer"}, "app_id": {"type": "string"}, "tags": {"type": "array", "items": {"type": "string"}},
        "bad-name": {"type": "string"}}, "required": ["app_id"]})
    assert s.splitlines()[0] == ("async def aicser.api.apps.shop_orders(*, app_id: str, limit: int = None, "
                                  "status: Literal['New', 'Ready'] = None, tags: list[str] = None) -> dict:")
    assert "status: Only these" in s and "bad-name" not in s


def test_call_paths():
    assert call_path("apps__shop_today") == "aicser.api.apps.shop_today"
    assert call_path("run_query") == "aicser.api.run_query"
    assert call_path("ai__decisions__list_definitions") == "aicser.api.ai.decisions.list_definitions"
