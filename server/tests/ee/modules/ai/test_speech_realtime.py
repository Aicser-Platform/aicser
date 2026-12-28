"""Read-aloud on OpenAI's realtime voice: word for word, calm by default, audio collected as WAV."""

import asyncio
import base64
import struct
from types import SimpleNamespace

import pytest

from ee.modules.ai.services import speech


class FakeConn:
    def __init__(self, events):
        self.sent = []
        self._events = events
        self.session = SimpleNamespace(update=self._record("session.update"))
        self.conversation = SimpleNamespace(item=SimpleNamespace(create=self._record("conversation.item.create")))
        self.response = SimpleNamespace(create=self._record("response.create"))

    def _record(self, name):
        async def call(**kw):
            self.sent.append((name, kw))
        return call

    def __aiter__(self):
        async def gen():
            for e in self._events:
                yield e
        return gen()


def ev(kind, **kw):
    return SimpleNamespace(type=kind, **kw)


def test_reads_the_text_word_for_word_and_returns_wav():
    pcm = b"\x01\x00\x02\x00" * 10
    conn = FakeConn([
        ev("session.updated"),
        ev("response.output_audio.delta", delta=base64.b64encode(pcm[:20]).decode()),
        ev("response.output_audio.delta", delta=base64.b64encode(pcm[20:]).decode()),
        ev("response.done"),
        ev("response.output_audio.delta", delta=base64.b64encode(b"late").decode()),
    ])
    wav = asyncio.run(speech.read_with_realtime(conn, "Sales rose 12%.", style=speech.DEFAULT_STYLE, voice="marin", speed=3))
    assert wav[:4] == b"RIFF" and wav[8:12] == b"WAVE"
    assert struct.unpack("<I", wav[24:28])[0] == speech.PCM_RATE
    assert wav[44:] == pcm  # nothing after response.done
    names = [n for n, _ in conn.sent]
    assert names == ["session.update", "conversation.item.create", "response.create"]
    session = conn.sent[0][1]["session"]
    assert "word for word" in session["instructions"] and speech.DEFAULT_STYLE in session["instructions"]
    assert session["audio"]["output"]["voice"] == "marin"
    assert session["audio"]["output"]["speed"] == 1.5  # kept within what the voice takes
    assert conn.sent[1][1]["item"]["content"][0]["text"] == "Sales rose 12%."


def test_an_error_or_silence_is_a_failure():
    with pytest.raises(RuntimeError):
        asyncio.run(speech.read_with_realtime(FakeConn([ev("error", error=SimpleNamespace(message="bad"))]), "x",
                                              style="s", voice="v", speed=1))
    with pytest.raises(RuntimeError):
        asyncio.run(speech.read_with_realtime(FakeConn([ev("response.done")]), "x", style="s", voice="v", speed=1))


def test_defaults_and_install_overrides(monkeypatch):
    for k in ("AISER_TTS_INSTRUCTIONS", "AISER_TTS_VOICE"):
        monkeypatch.delenv(k, raising=False)
    assert speech._style("") == speech.DEFAULT_STYLE and speech._voice() == "marin"
    monkeypatch.setenv("AISER_TTS_INSTRUCTIONS", "Bright and quick.")
    monkeypatch.setenv("AISER_TTS_VOICE", "cedar")
    assert speech._style("") == "Bright and quick." and speech._style("Whisper.") == "Whisper."
    assert speech._voice() == "cedar"


def test_openai_key_alone_uses_the_realtime_voice(monkeypatch):
    for k in ("AISER_TTS_URL", "AISER_TTS_MODEL"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    seen = {}

    async def fake(text, model, *, style, speed):
        seen.update(text=text, model=model, style=style)
        return b"RIFF", "audio/wav"

    monkeypatch.setattr(speech, "_realtime_speech", fake)
    assert asyncio.run(speech.speak("Hello")) == (b"RIFF", "audio/wav")
    assert seen == {"text": "Hello", "model": "openai/gpt-realtime-2.1-mini", "style": speech.DEFAULT_STYLE}
