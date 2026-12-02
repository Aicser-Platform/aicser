"""Interview and focus-group transcripts keep their timestamps and speakers, so answers can cite
where something was said."""

import pytest

from src.modules.knowledge.services.document_ingestion_service import DocumentIngestionService, parse_transcript

VTT = """WEBVTT

00:00:05.000 --> 00:00:09.000
<v Moderator>What do you like about MILO at breakfast?

00:12:31.400 --> 00:12:36.000
<v Participant 3>It keeps the kids full until lunch, but the 1kg pack is hard to find now.
"""

SRT = """1
00:00:01,000 --> 00:00:04,000
Interviewer: How often do you buy it?

2
00:03:10,500 --> 00:03:14,000
Mother of two: Every week, from the corner shop.
"""


def test_vtt_and_srt_cues_keep_time_and_speaker():
    assert parse_transcript(VTT)[1] == (751.4, "Participant 3",
                                        "It keeps the kids full until lunch, but the 1kg pack is hard to find now.")
    assert parse_transcript(SRT)[1][:2] == (190.5, "Mother of two")


@pytest.mark.asyncio
async def test_sections_cite_their_timestamps(tmp_path):
    path = tmp_path / "fgd.vtt"
    path.write_text(VTT)
    svc = DocumentIngestionService.__new__(DocumentIngestionService)
    sections, meta = await svc._parse_transcript(str(path), "fgd.vtt")
    assert meta["cues"] == 2 and len(sections) == 2  # 12 minutes apart: two sections
    assert sections[1].text.startswith("[00:12:31] Participant 3: It keeps the kids full")
    assert sections[1].heading == "Transcript 00:12:31–00:12:31"
    assert DocumentIngestionService._detect_file_type("fgd.srt") == "transcript"
