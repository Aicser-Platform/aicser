"""A dashboard becomes a deck like every other deck: designed slides, real chart pictures, the editor's .pptx."""

import asyncio
import uuid
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest

E = pytest.importorskip("ee.modules.ai.services.export_artifacts_service")

PNG = b"\x89PNG\r\n\x1a\nfake"
DASH = str(uuid.uuid4())


def test_a_dashboard_deck_has_its_charts_as_pictures_and_its_actions(monkeypatch, tmp_path):
    import src.db.session as S
    from src.modules.charts.services.v2 import dashboard_chart_service as DCS
    from src.modules.charts.services.v2 import dashboard_service as DS
    from src.modules.exports import chart_images as CI
    from src.modules.exports import slide_images as SI
    from src.modules.office_files import brand as B
    from src.modules.office_files import slide_template as T

    seen = {}

    @asynccontextmanager
    async def session():
        yield None

    async def get_by_id(self, did):
        assert isinstance(did, uuid.UUID)
        return SimpleNamespace(name="Sales", description="", config={
            "key_insight": "Kampot doubled", "recommendations": [{"action": "Visit Kampot", "owner": "Sok"}]})

    async def list_charts(self, did):
        return [SimpleNamespace(id=uuid.uuid4(), title="Revenue by month", chart_type="bar",
                                chart_options={"subtitle": "Peak in August", "series": []}),
                SimpleNamespace(id=uuid.uuid4(), title="Note", chart_type="text", chart_options={})]

    async def charts(options, **kw):
        return [PNG for _ in options]

    async def pptx(body, title):
        seen["body"] = body
        return b"PK-deck"

    async def nothing(*a, **k):
        return None

    monkeypatch.setattr(S, "async_session", session)
    monkeypatch.setattr(DS.DashboardService, "get_by_id", get_by_id, raising=False)
    monkeypatch.setattr(DCS.DashboardChartService, "list_charts", list_charts)
    monkeypatch.setattr(CI, "render_chart_images", charts)
    monkeypatch.setattr(SI, "render_pptx", pptx)
    monkeypatch.setattr(B, "brand_theme", nothing)
    monkeypatch.setattr(T, "org_template", nothing)
    monkeypatch.setattr(E, "_ARTIFACTS_ROOT", tmp_path)
    out = asyncio.run(E.generate_dashboard_pptx(DASH, org_id=str(uuid.uuid4())))
    assert out["success"], out
    designs = [s["design"] for s in seen["body"]["slides"]]
    assert designs == ["title", "bullets", "chart", "actions"]  # the text widget is not a chart slide
    chart = seen["body"]["slides"][2]
    assert any(e["kind"] == "image" and e.get("chartId") for e in chart["elements"])
    assert "Peak in August" in str(chart["elements"])
