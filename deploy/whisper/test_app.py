"""AicserAI speech: which model transcribes, and text to speech when it is on or off (models stubbed)."""

import importlib
import io
import sys
import types
import wave

import pytest
from fastapi.testclient import TestClient


class _Info:
    def __init__(self, language, probability=0.95):
        self.language = language
        self.language_probability = probability


class _FakeWhisper:
    calls = []

    def __init__(self, name, device="cpu", compute_type="int8"):
        self.name, self.compute_type = name, compute_type

    def transcribe(self, path, language=None, **kwargs):
        _FakeWhisper.calls.append((self.name, language, self.compute_type))
        head = open(path, "rb").read()
        detected = "km" if head.startswith(b"KM") else "zh" if head.startswith(b"ZH") else "en"
        probability = 0.4 if head.startswith(b"ZH?") else 0.95
        return (iter([types.SimpleNamespace(text=f" {self.name}:{language or detected} ")]),
                _Info(language or detected, probability))


@pytest.fixture
def load(monkeypatch):
    def _load(**env):
        for k in ("KHMER_MODEL", "WHISPER_PRELOAD", "WHISPER_API_KEY"):
            monkeypatch.delenv(k, raising=False)
        monkeypatch.setenv("WHISPER_PRELOAD", "0")
        for k, v in env.items():
            monkeypatch.setenv(k, v)
        monkeypatch.setitem(sys.modules, "faster_whisper", types.SimpleNamespace(WhisperModel=_FakeWhisper))
        _FakeWhisper.calls = []
        sys.modules.pop("app", None)
        return importlib.import_module("app")
    return _load


def _post(client, data: bytes, **form):
    return client.post("/v1/audio/transcriptions", files={"file": ("a.wav", data, "audio/wav")}, data=form).json()


def test_without_a_khmer_model_whisper_does_everything(load):
    app = load()
    client = TestClient(app.app)
    assert _post(client, b"KM...")["model"] == "small"
    assert _post(client, b"EN...", model="preview")["model"] == "base"


def test_khmer_speech_goes_to_the_khmer_model(load):
    app = load(KHMER_MODEL="/opt/aicser-ai/khmer-asr")
    client = TestClient(app.app)
    asked = _post(client, b"EN...", language="km-KH")
    assert asked["model"] == "/opt/aicser-ai/khmer-asr" and asked["text"].endswith(":km")
    detected = _post(client, b"KM spoken")
    assert detected["model"] == "/opt/aicser-ai/khmer-asr"
    # English and mixed speech: the Khmer fine-tune handles those too.
    assert _post(client, b"EN spoken")["model"] == "/opt/aicser-ai/khmer-asr"
    # Khmer mistaken for Chinese (unsure): still the Khmer model. Clearly another language: Whisper.
    assert _post(client, b"ZH? unsure")["model"] == "/opt/aicser-ai/khmer-asr"
    assert _post(client, b"ZH clearly")["model"] == "small"
    assert _post(client, b"EN", language="en")["model"] == "small"
    # The Khmer model runs at full precision and is told its language.
    assert ("/opt/aicser-ai/khmer-asr", "km", "float32") in _FakeWhisper.calls
    # Live preview words stay on the fast model (no detection pass).
    assert _post(client, b"KM spoken", model="preview")["model"] == "base"


def test_text_to_speech_is_off_without_voxcpm(load, monkeypatch):
    monkeypatch.setitem(sys.modules, "voxcpm", None)
    app = load()
    client = TestClient(app.app)
    r = client.post("/v1/audio/speech", json={"input": "សួស្តី"})
    assert r.status_code == 503 and "off" in r.json()["detail"]
    assert client.get("/health").json()["tts"] is False


def test_text_to_speech_returns_a_wav(load, monkeypatch):
    np = pytest.importorskip("numpy")
    said = {}

    class _Voice:
        tts_model = types.SimpleNamespace(sample_rate=16000)

        @classmethod
        def from_pretrained(cls, name, load_denoiser=False):
            return cls()

        def generate(self, text, cfg_value, inference_timesteps):
            said["text"] = text
            return np.zeros(1600, dtype=np.float32)

    monkeypatch.setitem(sys.modules, "voxcpm", types.SimpleNamespace(VoxCPM=_Voice))
    app = load()
    client = TestClient(app.app)
    r = client.post("/v1/audio/speech", json={"input": "សួស្តី  បង", "instructions": "a calm voice"})
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    with wave.open(io.BytesIO(r.content)) as w:
        assert (w.getframerate(), w.getnframes()) == (16000, 1600)
    assert said["text"] == "(a calm voice)សួស្តី បង"
    assert client.post("/v1/audio/speech", json={"input": ""}).status_code == 400
    assert client.post("/v1/audio/speech", json={"input": "x" * 3000}).status_code == 413


def test_a_key_is_required_when_set(load):
    app = load(WHISPER_API_KEY="secret")
    client = TestClient(app.app)
    r = client.post("/v1/audio/transcriptions", files={"file": ("a.wav", b"EN", "audio/wav")})
    assert r.status_code == 401
