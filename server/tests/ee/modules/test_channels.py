"""Channels: names, mentions, what a deleted message still shows, and what a card may carry."""
from datetime import datetime, timezone

import pytest

from ee.modules.channels import service as S


def test_names_are_normalised_and_checked():
    assert S.normalize_name("Sales Team!") == "sales-team"
    assert S.normalize_name("  ops_kh ") == "ops_kh"
    with pytest.raises(S.ChannelError):
        S.normalize_name("!!!")


def test_mentions_are_people_channel_or_aicser():
    uid = "0b7e7c4e-1b9e-4c9a-9a51-2a3f4d5e6f70"
    body = f"hey <@{uid}> and <@channel>, <@aicser> what's left? <@{uid}> <script>"
    assert S.mentions_in(body) == [uid, "channel", "aicser"]


def test_a_deleted_message_keeps_its_place_but_not_its_words():
    row = {"id": "m", "channel_id": "c", "seq": 3, "thread_root_id": None, "author_id": "u", "kind": "text",
           "body": "secret", "mentions": ["x"], "attachments": [{"id": "f"}], "cards": [], "meta": {"a": 1},
           "client_id": None, "reply_count": 2, "last_reply_at": None, "edited_at": None,
           "deleted_at": datetime.now(timezone.utc), "created_at": datetime.now(timezone.utc)}
    out = S.message_out(row)
    assert out["deleted"] and out["body"] == "" and out["attachments"] == [] and out["meta"] == {}
    assert out["seq"] == 3 and out["reply_count"] == 2


def test_cards_and_files_are_cleaned():
    cards = S._clean_cards([{"kind": "chart", "id": "1", "title": "Sales", "evil": "x"}, {"kind": "shell", "id": "2"}])
    assert cards == [{"kind": "chart", "id": "1", "title": "Sales"}]
    files = S._clean_attachments([{"id": "f1", "name": "a.pdf", "size": "12"}, {"name": "no id"}])
    assert files == [{"id": "f1", "name": "a.pdf", "type": "", "size": 12}]


def test_a_voice_message_keeps_its_length_and_loudness():
    [a] = S._clean_attachments([{"id": "f1", "voice": {"seconds": 4.26, "wave": [0, 99, -3, 12], "evil": "x"}}])
    assert a["voice"] == {"seconds": 4.3, "wave": [0, 31, 0, 12]}
    for bad in ({"seconds": "x"}, {"seconds": 0}, {"seconds": 3, "wave": ["loud"]}, {"seconds": float("nan")}, "voice", {"seconds": 1, "wave": 5}):
        assert "voice" not in S._clean_attachments([{"id": "f1", "voice": bad}])[0]
    assert len(S._clean_voice({"seconds": 1, "wave": [1] * 500})["wave"]) == 64


@pytest.mark.asyncio
async def test_only_sound_files_can_be_voice_messages():
    class Rows:
        def mappings(self): return self
        def all(self): return [{"id": "a", "name": "v.webm", "content_type": "audio/webm", "size": 9},
                               {"id": "b", "name": "x.pdf", "content_type": "application/pdf", "size": 9}]

    class Db:
        async def execute(self, *_): return Rows()

    voice = {"seconds": 2.0, "wave": [1]}
    out = await S._own_files(Db(), "c", [{"id": "a", "voice": voice}, {"id": "b", "voice": voice}, {"id": "stranger"}])
    assert [(x["id"], x.get("voice")) for x in out] == [("a", voice), ("b", None)]


def test_recorded_types_lose_their_codec():
    assert S.plain_type("audio/webm;codecs=opus") == "audio/webm"
    assert S.plain_type(None) == "application/octet-stream"


def test_notifications_say_it_is_a_voice_message():
    from ee.modules.channels.notify import _sent

    assert _sent([{"id": "a", "voice": {"seconds": 1}}]) == "Sent a voice message"
    assert _sent([{"id": "a"}]) == "Sent a file"
