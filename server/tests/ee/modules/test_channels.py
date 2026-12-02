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
