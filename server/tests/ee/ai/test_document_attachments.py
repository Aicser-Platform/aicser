"""Text documents attached in chat are read: notes, web pages, saved emails, RTF."""

import base64

import pytest

from ee.modules.ai.services.multimodal_ingestion import document_text, ingest_attachments


def test_each_kind_gives_its_words_without_markup():
    assert document_text(b"<html><style>p{}</style><p>Revenue &amp; costs</p></html>", "page.html") == "Revenue & costs"
    eml = (b"From: ana@example.org\r\nSubject: Q3 numbers\r\nContent-Type: text/plain\r\n\r\nRevenue rose 12%.\r\n")
    out = document_text(eml, "note.eml")
    assert "Subject: Q3 numbers" in out and "Revenue rose 12%." in out
    assert document_text(rb"{\rtf1\ansi Hello \b world\b0}", "a.rtf") == "Hello world"
    assert document_text("សួស្តី\n\n\n\nពិភពលោក".encode(), "km.txt") == "សួស្តី\n\nពិភពលោក"


@pytest.mark.asyncio
async def test_a_text_document_reaches_the_answer():
    att = {"type": "document", "name": "plan.md", "mime_type": "text/markdown",
           "base64": base64.b64encode(b"# Plan\nOpen two stores in Siem Reap.").decode()}
    ctx = await ingest_attachments([att], litellm_service=None)
    assert "Open two stores in Siem Reap." in ctx.text_excerpt and "document" in ctx.modalities
