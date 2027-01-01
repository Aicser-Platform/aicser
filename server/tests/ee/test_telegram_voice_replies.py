"""Spoken questions on Telegram (and on connected channels) get spoken answers: read back only after a voice note, in the answer's own words,
as a real voice note, with the person's (or the shop's) say, and Khmer heard as Khmer."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Telegram is enterprise-only")


def _message():
    return SimpleNamespace(reply_voice=AsyncMock(), reply_audio=AsyncMock(), reply_text=AsyncMock(), chat_id=7)


def test_an_answer_is_read_as_it_would_be_said():
    from src.modules.telegram.voice_reply import MAX_CHARS, speakable

    said = speakable("## Sales\n\n**Total:** $1,200 📈\n- North [details](https://x.y/z)\n```sql\nSELECT 1\n```\n| a | b |")
    assert said == "Sales.\nTotal: $1,200.\nNorth details."
    assert speakable("ចំណូលកើនឡើង។ " * 400).endswith("។") and len(speakable("ចំណូលកើនឡើង។ " * 400)) <= MAX_CHARS
    assert speakable("") == ""


@pytest.mark.asyncio
async def test_only_a_spoken_question_is_read_back(monkeypatch):
    from ee.modules.ai.services import speech
    from src.modules.telegram import voice_reply as V

    monkeypatch.setattr(speech, "try_speak", AsyncMock(return_value=(b"OggS-voice", "audio/ogg")))
    message = _message()
    assert await V.after(message, "Sales rose 12%.") is False  # typed: never read aloud
    message.reply_voice.assert_not_awaited()

    mark = V.asked_by_voice.set("user-1")
    try:
        assert await V.after(message, "Sales rose 12%.") is True
    finally:
        V.asked_by_voice.reset(mark)
    message.reply_voice.assert_awaited_once_with(voice=b"OggS-voice")
    speech.try_speak.assert_awaited_with("Sales rose 12%.")


@pytest.mark.asyncio
async def test_no_voice_for_the_answer_leaves_the_text_alone(monkeypatch):
    from ee.modules.ai.services import speech
    from src.modules.telegram import voice_reply as V

    monkeypatch.setattr(speech, "try_speak", AsyncMock(return_value=None))  # no service, or none for Khmer here
    message = _message()
    mark = V.asked_by_voice.set("user-1")
    try:
        assert await V.after(message, "ចំណូលកើនឡើង") is False
    finally:
        V.asked_by_voice.reset(mark)
    message.reply_voice.assert_not_awaited()
    message.reply_text.assert_not_awaited()  # nothing said about it: the answer is already there


@pytest.mark.asyncio
async def test_other_audio_becomes_a_voice_note_or_goes_as_audio(monkeypatch):
    from src.modules.telegram import voice_reply as V

    assert await V._as_voice_note(b"x", "audio/ogg") == (b"x", "voice")
    monkeypatch.setattr(V.shutil, "which", lambda name: None)
    assert await V._as_voice_note(b"RIFF", "audio/wav") == (b"RIFF", "audio")


@pytest.mark.asyncio
async def test_wav_from_the_speech_service_is_made_into_a_telegram_voice_note():
    import shutil

    from ee.modules.ai.services.speech import wav_from_pcm16
    from src.modules.telegram import voice_reply as V

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg not installed here (the server image has it)")
    wav = wav_from_pcm16(b"\x00\x00" * 24_000)  # one second of silence
    sound, kind = await V._as_voice_note(wav, "audio/wav")
    assert kind == "voice" and sound.startswith(b"OggS")


@pytest.mark.asyncio
async def test_the_person_and_the_shop_decide(monkeypatch):
    from src.modules.telegram import voice_reply as V
    from src.modules.user import user_setting_repository as R

    stored = {}

    async def get_setting(self, user_id, key):
        return SimpleNamespace(value=stored[key]) if key in stored else None

    async def set_setting(self, user_id, key, value):
        stored[key] = value

    monkeypatch.setattr(R.UserSettingRepository, "get_setting", get_setting)
    monkeypatch.setattr(R.UserSettingRepository, "set_setting", set_setting)
    assert await V.wanted("u1")  # on until they turn it off
    await V.set_wanted("u1", False)
    assert not await V.wanted("u1")
    assert stored == {"voiceReplies": "false"}  # the one account preference web Settings shows
    stored["voiceReplies"] = "true"
    assert await V.wanted("u1")
    assert not await V.wanted(None)

    assert V.shop_allows(SimpleNamespace(settings={}))
    assert not V.shop_allows(SimpleNamespace(settings={"assistant": {"voice_replies": False}}))


@pytest.mark.asyncio
async def test_voice_command_switches_it(monkeypatch):
    from src.modules.telegram import auth
    from src.modules.telegram import voice_reply as V

    state = {"on": True}
    monkeypatch.setattr(auth, "get_user_by_chat_id", AsyncMock(return_value=SimpleNamespace(id="u1")))
    monkeypatch.setattr(V, "wanted", AsyncMock(side_effect=lambda uid: state["on"]))
    monkeypatch.setattr(V, "set_wanted", AsyncMock(side_effect=lambda uid, on: state.update(on=on)))
    msg = _message()
    await V.voice_command(SimpleNamespace(effective_message=msg), SimpleNamespace(args=[]))
    assert state["on"] is False and "off" in msg.reply_text.call_args.args[0]
    await V.voice_command(SimpleNamespace(effective_message=msg), SimpleNamespace(args=["on"]))
    assert state["on"] is True and "on" in msg.reply_text.call_args.args[0]


@pytest.mark.asyncio
async def test_a_voice_note_is_heard_in_khmer_then_answered_in_voice(monkeypatch):
    from src.modules.telegram import handlers, language, shop_chat
    from src.modules.telegram import voice_reply as V

    user = SimpleNamespace(id="u1", telegram_status="connected")
    monkeypatch.setattr(handlers, "get_user_by_chat_id", AsyncMock(return_value=user))
    monkeypatch.setattr(handlers.storefront, "session", AsyncMock(return_value=None))
    monkeypatch.setattr(language, "app_language", AsyncMock(return_value="km"))
    heard = AsyncMock(return_value="លក់បានប៉ុន្មាន?")
    monkeypatch.setattr(shop_chat, "heard", heard)
    monkeypatch.setattr(V, "wanted", AsyncMock(return_value=True))
    seen = {}

    async def ask(update, context, text):
        seen["asked"], seen["by_voice"] = text, V.asked_by_voice.get()

    monkeypatch.setattr(handlers, "_ask", ask)
    message = SimpleNamespace(voice=SimpleNamespace(duration=3), audio=None, chat_id=7, reply_text=AsyncMock())
    await handlers.handle_media(SimpleNamespace(message=message, effective_user=SimpleNamespace(language_code="en")),
                                SimpleNamespace(user_data={}))
    assert heard.await_args.kwargs["language"] == "km"
    assert seen == {"asked": "លក់បានប៉ុន្មាន?", "by_voice": "u1"}
    assert V.asked_by_voice.get() is None  # only for that question

    monkeypatch.setattr(V, "wanted", AsyncMock(return_value=False))  # turned off with /voice
    await handlers.handle_media(SimpleNamespace(message=message, effective_user=SimpleNamespace(language_code="en")),
                                SimpleNamespace(user_data={}))
    assert seen["by_voice"] is None


@pytest.mark.asyncio
async def test_an_agent_task_asked_by_voice_is_read_back_when_it_finishes(monkeypatch):
    from src.modules.agent import notify
    from src.modules.telegram import agent_chat, formatting
    from src.modules.telegram import voice_reply as V

    monkeypatch.setattr(agent_chat, "_clear_status", AsyncMock())
    monkeypatch.setattr(agent_chat, "_send_charts", AsyncMock())
    monkeypatch.setattr(formatting, "to_user", AsyncMock(return_value=True))
    monkeypatch.setattr(notify, "_task_link", lambda run: None)
    from src.modules.telegram import language

    monkeypatch.setattr(language, "app_language", AsyncMock(return_value="en"))
    spoken = AsyncMock(return_value=True)
    monkeypatch.setattr(V, "to_user", spoken)
    run = SimpleNamespace(user_id="u1", status="completed", result={"answer": "Done: 3 reports."},
                          context={"reply_on": "telegram", "voice_reply": True})
    await agent_chat.send_finished(run)
    spoken.assert_awaited_once_with("u1", "Done: 3 reports.")
    spoken.reset_mock()
    await agent_chat.send_finished(SimpleNamespace(**{**run.__dict__, "context": {"reply_on": "telegram"}}))
    spoken.assert_not_awaited()


def _turn(provider="whatsapp", **contact):
    from src.modules.messaging.adapters import Inbound
    from src.modules.messaging.inbound import Turn

    item = Inbound(kind="audio", account_external_id="n1", sender_id="85512", media={"id": "m1", "mime_type": "audio/ogg"})
    return Turn(account={"id": "a1", "provider": provider, "organization_id": "o1"}, thread={"id": "t1"},
                contact={"phone": "85512345678", **contact}, item=item)


@pytest.mark.asyncio
async def test_a_channel_voice_note_is_heard_with_khmer_hinted(monkeypatch):
    from src.modules.ai.services import multimodal_ingestion as M
    from src.modules.messaging import voice as MV

    turn = _turn()
    turn.media = AsyncMock(return_value={"data": b"ogg", "mime_type": "audio/ogg"})
    heard = AsyncMock(return_value=" តើមានអាវពណ៌ខៀវទេ? ")
    monkeypatch.setattr(M, "_transcribe_audio", heard)
    assert await MV.hear(turn) == "តើមានអាវពណ៌ខៀវទេ?"
    assert heard.call_args.kwargs["language"] == "km"  # a Cambodian number

    assert await MV.language_of({"phone": "14155550100"}) == ""
    heard.side_effect = RuntimeError("down")
    assert await MV.hear(turn) is None  # the handler says it couldn't hear


@pytest.mark.asyncio
async def test_a_channel_answer_to_a_voice_note_goes_back_as_one_voice_note(monkeypatch):
    from src.modules.messaging import send as SEND
    from src.modules.telegram import voice_reply as V

    sent = []

    async def send(thread_id, **kw):
        sent.append(kw)
        return {"status": "queued", "message_id": f"m{len(sent)}"}

    monkeypatch.setattr(SEND, "send", send)
    monkeypatch.setattr(V, "read_aloud", AsyncMock(return_value=(b"opus", "voice", "audio/ogg")))
    turn = _turn()
    turn.spoken = turn.speak_back = True
    await turn.reply("🛍 Yes, blue in M and L.")
    await turn.reply("Your order: 1 blue shirt", buttons=[("ok", "Place order")])
    assert [bool(k.get("media")) for k in sent] == [False, True, False]  # the answer once, then text
    assert sent[1]["media"]["mime_type"] == "audio/ogg" and sent[1]["sender"] == "assistant"

    sent.clear()
    quiet = _turn()
    quiet.spoken, quiet.speak_back = True, False  # the shop or the person said no
    await quiet.reply("Yes.")
    held = _turn("messenger")
    held.spoken = held.speak_back = True  # Messenger takes text only here
    await held.reply("Yes.")
    notice = _turn()
    notice.spoken = notice.speak_back = True
    await notice.reply("Got it, carrying on.", sender="system")
    assert [bool(k.get("media")) for k in sent] == [False, False, False]


@pytest.mark.asyncio
async def test_a_reply_waiting_for_approval_is_not_read_aloud(monkeypatch):
    from src.modules.messaging import send as SEND
    from src.modules.telegram import voice_reply as V

    sent = []

    async def send(thread_id, **kw):
        sent.append(kw)
        return {"status": "pending", "message_id": "m1"}

    monkeypatch.setattr(SEND, "send", send)
    speak = AsyncMock(return_value=(b"opus", "voice", "audio/ogg"))
    monkeypatch.setattr(V, "read_aloud", speak)
    turn = _turn()
    turn.spoken = turn.speak_back = True
    await turn.reply("Yes.")
    assert len(sent) == 1 and not speak.called


@pytest.mark.asyncio
async def test_a_shop_hears_a_spoken_order_and_the_owner_decides_on_voice(monkeypatch):
    from src.modules.apps import shop_channel as C
    from src.modules.apps import storefront as SF

    app = SimpleNamespace(id="s1", created_by=None, settings={"assistant": {"voice_replies": False}})
    monkeypatch.setattr(C, "_app", AsyncMock(return_value=app))
    monkeypatch.setattr(C, "customer_for", AsyncMock(return_value={"id": "c1", "name": "Dara"}))
    monkeypatch.setattr(SF, "turn", AsyncMock(return_value={"reply": "", "draft": None, "pay": None, "ask_owner": False}))
    from src.modules.apps import shop_orders as O

    monkeypatch.setattr(O, "decide", AsyncMock(return_value="allow"))
    turn = _turn()
    turn.item.kind, turn.item.text, turn.spoken = "text", "two blue shirts", True
    turn.history = AsyncMock(return_value=[])
    await C.handle(turn)
    assert SF.turn.call_args.args[2] == "two blue shirts" and turn.speak_back is False

    app.settings = {}
    await C.handle(turn)
    assert turn.speak_back is True
