"""Unit tests for Phase 3 (value-level redaction, rate limiting, CSP), Phase 4 (referral activation),
and Phase 5 (diagram_create/edit, ebook_compile, inspect_media)."""

from __future__ import annotations

import base64
import struct
import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.core.redaction import scrub_text, scrub_value
from src.core.tool_registry import ToolCaller, ToolError
from src.modules.office_files import universal_output_tools as U
from src.modules.share_links import service as S


def _caller() -> ToolCaller:
    return ToolCaller(user_id=str(uuid.uuid4()), organization_id=None, project_id=None, run_id=None)


# ── Phase 3: Value-level secret & PII redaction ─────────────────────────────────────────────


def test_scrub_text_redacts_secrets_and_pii_in_prose():
    jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF1234567890"
    raw = (
        f"Email alice@acme.com or call +1-415-555-0199. SSN 123-45-6789. "
        f"Key sk-proj-abcdefghij123456789012345, AWS AKIAIOSFODNN7EXAMPLE, "
        f"DSN postgres://admin:supersecret@db.internal/app, JWT {jwt}."
    )
    cleaned = scrub_text(raw, scrub_pii=True)
    for leaked in ("alice@acme.com", "555-0199", "123-45-6789", "sk-proj-", "AKIAIOSFODNN7EXAMPLE", "supersecret", "eyJhbGci"):
        assert leaked not in cleaned
    assert "[REDACTED_EMAIL]" in cleaned
    assert "[REDACTED_PHONE]" in cleaned
    assert "[REDACTED_SSN]" in cleaned
    assert "[REDACTED_API_KEY]" in cleaned
    assert "[REDACTED_AWS_KEY]" in cleaned
    assert "[REDACTED_DSN]@" in cleaned
    assert "[REDACTED_JWT]" in cleaned


def test_scrub_value_preserves_emails_when_scrub_pii_false_but_scrubs_secrets():
    out = scrub_value(
        {"note": "Send to bob@acme.com using Bearer supersecrettoken1234567890", "password": "abc"},
        scrub_pii=False,
    )
    assert out["password"] == "***"
    assert "bob@acme.com" in out["note"]
    assert "supersecrettoken1234567890" not in out["note"]


def test_session_snapshot_scrubs_literal_pii_and_keys_in_messages():
    snap = S.public_snapshot(
        {
            "goal": "Check customer john@example.com",
            "messages": [
                {"role": "user", "content": "My key is sk-proj-1234567890abcdefghij1234 and email john@example.com"},
                {"role": "assistant", "content": "Done for john@example.com."},
            ],
        },
        kind="session",
    )
    assert "john@example.com" not in snap["goal"]
    assert "sk-proj-" not in snap["messages"][0]["content"]
    assert "[REDACTED_EMAIL]" in snap["messages"][1]["content"]


@pytest.mark.asyncio
async def test_frame_ancestors_csp_and_password_rate_limit(monkeypatch):
    assert S.frame_ancestors_header([]) is None
    csp = S.frame_ancestors_header(["portal.acme.com", "https://docs.acme.com"])
    assert csp == "frame-ancestors 'self' https://portal.acme.com https://docs.acme.com"

    monkeypatch.setattr(S, "_redis", lambda: None)
    slug = f"rate_{uuid.uuid4().hex[:6]}"
    ip = "203.0.113.42"
    await S._clear_password_failures(ip, slug)
    for _ in range(S.PASSWORD_MAX_ATTEMPTS):
        await S._check_password_rate_limit(ip, slug)
        await S._record_password_failure(ip, slug)
    with pytest.raises(HTTPException) as err:
        await S._check_password_rate_limit(ip, slug)
    assert err.value.status_code == 429
    await S._clear_password_failures(ip, slug)


# ── Phase 4: Referral activation ────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_activate_referral_marks_signed_up_row_activated():
    row = SimpleNamespace(
        referral_code="r_abc1234567",
        referrer_user_id=uuid.uuid4(),
        referred_user_id=uuid.uuid4(),
        status="signed_up",
        reward_credits=25.0,
        activated_at=None,
    )

    class ActDb:
        committed = False

        async def execute(self, *_a, **_k):
            class R:
                def scalars(self):
                    return self

                def first(self):
                    return row

            return R()

        async def commit(self):
            self.committed = True

    db = ActDb()
    out = await S.activate_referral(db, str(row.referred_user_id))
    assert out is not None and out["status"] == "activated" and out["reward_credits"] == 25.0
    assert row.status == "activated" and row.activated_at is not None and db.committed is True


# ── Phase 5: Diagram, Ebook & Media Inspection Tools ────────────────────────────────────────


@pytest.mark.asyncio
async def test_diagram_create_sanitizes_svg_and_diagram_edit_updates_version():
    created = await U.diagram_create(
        _caller(),
        {
            "format": "svg",
            "title": "Architecture",
            "source": '<svg viewBox="0 0 100 100" onload="alert(1)"><script>evil()</script><rect width="10" height="10"/></svg>',
        },
    )
    assert created["version"] == 1
    assert "<script>" not in created["source"]
    assert "onload" not in created["source"]
    assert created["warnings"]

    edited = await U.diagram_edit(
        _caller(),
        {
            "format": "svg",
            "title": "Architecture",
            "version": created["version"],
            "source": created["source"],
            "find": 'width="10"',
            "replace": 'width="40"',
        },
    )
    assert edited["version"] == 2
    assert 'width="40"' in edited["source"]


@pytest.mark.asyncio
async def test_ebook_compile_builds_toc_html_and_reading_time():
    out = await U.ebook_compile(
        _caller(),
        {
            "title": "Modern Analytics Handbook",
            "subtitle": "From Data to Decisions",
            "author": "Aicser",
            "theme": "editorial",
            "chapters": [
                {"title": "Foundations", "body_markdown": "Data governance starts with clear metrics.\n\n- Metric A\n- Metric B"},
                {"title": "Execution", "body_markdown": "Connect insights to closed-loop actions."},
            ],
        },
    )
    assert out["chapter_count"] == 2
    assert out["word_count"] > 10
    assert out["estimated_reading_minutes"] >= 1
    assert "## Table of Contents" in out["markdown"]
    assert "Chapter 1: Foundations" in out["html"]
    assert "<nav class=\"toc\">" in out["html"]


@pytest.mark.asyncio
async def test_inspect_media_detects_png_dimensions_and_wav_audio():
    # Minimal valid PNG header with 320x240 IHDR.
    png_bytes = b"\x89PNG\r\n\x1a\n" + struct.pack(">I4sII", 13, b"IHDR", 320, 240) + b"\x00" * 16
    png_info = await U.inspect_media(_caller(), {"data_base64": base64.b64encode(png_bytes).decode()})
    assert png_info["format"] == "png"
    assert png_info["modality"] == "image"
    assert png_info["width"] == 320 and png_info["height"] == 240

    # Minimal WAV header: 1 channel, 16000 Hz, 32000 bytes/sec, 32000 data bytes = 1.0s.
    wav_header = (
        b"RIFF" + struct.pack("<I", 36 + 32000) + b"WAVEfmt "
        + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16)
        + b"data" + struct.pack("<I", 32000)
    )
    wav_bytes = wav_header + b"\x00" * 32000
    wav_info = await U.inspect_media(_caller(), {"data_base64": base64.b64encode(wav_bytes).decode()})
    assert wav_info["format"] == "wav"
    assert wav_info["modality"] == "audio"
    assert wav_info["sample_rate"] == 16000
    assert wav_info["duration_seconds"] == 1.0

    with pytest.raises(ToolError):
        await U.inspect_media(_caller(), {"data_base64": "not-valid-base64!!!"})
