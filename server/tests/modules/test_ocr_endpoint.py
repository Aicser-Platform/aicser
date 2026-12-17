"""A configured OCR server is used alone: pages never fall back to a cloud model."""

import base64

import pytest

from src.modules.knowledge.services.document_ingestion_service import DocumentIngestionService
from src.shared import ocr_endpoint


@pytest.mark.asyncio
async def test_pages_go_only_to_the_configured_server(monkeypatch):
    monkeypatch.setenv("OCR_ENDPOINT_URL", "http://gpu:8000/v1")
    # Pages are rendered once (src/shared/ocr), then each goes to the configured server and nowhere else.
    monkeypatch.setattr("src.shared.ocr.page_pngs", lambda path, pages: [(p, b"x") for p in pages])

    async def fake_read(png):
        return "Invoice total 990"

    monkeypatch.setattr(ocr_endpoint, "read_page", fake_read)
    svc = DocumentIngestionService.__new__(DocumentIngestionService)
    svc.ocr_confidence = {}
    out = await svc._ocr_pages("a.pdf", [1], "a.pdf")
    assert [(s.text, s.page_number, s.content_type) for s in out] == [("Invoice total 990", 2, "ocr")]
    assert svc.ocr_confidence == {2: 1.0}

    async def broken(png):
        raise RuntimeError("down")

    monkeypatch.setattr(ocr_endpoint, "read_page", broken)
    assert await svc._ocr_pages("a.pdf", [1], "a.pdf") == []
