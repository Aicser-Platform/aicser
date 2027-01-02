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

    prompts = []

    def transcribe(self, path, language=None, **kwargs):
        _FakeWhisper.calls.append((self.name, language, self.compute_type))
        _FakeWhisper.prompts.append(kwargs.get("initial_prompt"))
        head = open(path, "rb").read()
        detected = "km" if head.startswith(b"KM") else "zh" if head.startswith(b"ZH") else "en"
        probability = 0.4 if head.startswith(b"ZH?") else 0.95
        return (iter([types.SimpleNamespace(text=f" {self.name}:{language or detected} ")]),
                _Info(language or detected, probability))


@pytest.fixture
def load(monkeypatch):
    def _load(**env):
        for k in ("KHMER_MODEL", "KHMER_ENGINE", "WHISPER_PRELOAD", "WHISPER_API_KEY", "WHISPER_MODEL", "WHISPER_PREVIEW_MODEL",
                  "ASR_ENGINE"):
            monkeypatch.delenv(k, raising=False)
        monkeypatch.setenv("WHISPER_PRELOAD", "0")
        monkeypatch.setenv("TINYASR_LIB", "/nonexistent/libtinyasr.so")  # Whisper tests: no TinyASR here
        for k, v in env.items():
            monkeypatch.setenv(k, v)
        monkeypatch.setitem(sys.modules, "faster_whisper", types.SimpleNamespace(WhisperModel=_FakeWhisper))
        monkeypatch.setitem(sys.modules, "moonshine_onnx", None)
        monkeypatch.setitem(sys.modules, "piper", None)
        _FakeWhisper.calls = []
        sys.modules.pop("app", None)
        return importlib.import_module("app")
    return _load


def _post(client, data: bytes, **form):
    return client.post("/v1/audio/transcriptions", files={"file": ("a.wav", data, "audio/wav")}, data=form).json()


def test_without_a_khmer_model_whisper_does_everything(load):
    app = load()
    client = TestClient(app.app)
    assert _post(client, b"KM...")["model"] == "large-v3-turbo"
    assert _post(client, b"EN...", model="preview")["model"] == "base"


def test_moonshine_handles_english_live_preview(load, monkeypatch):
    app = load()
    monkeypatch.setitem(sys.modules, "moonshine_onnx", types.SimpleNamespace(transcribe=lambda _p, model="": ["hello world"]))
    client = TestClient(app.app)
    out = _post(client, b"EN...", model="preview", language="en-US")
    assert out["model"] == "moonshine/tiny" and out["text"] == "hello world"
    # Non-English preview falls back to Whisper base.
    assert _post(client, b"KM...", model="preview", language="km-KH")["model"] == "base"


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
    assert _post(client, b"ZH clearly")["model"] == "large-v3-turbo"
    assert _post(client, b"EN", language="en")["model"] == "large-v3-turbo"
    # The Khmer model runs at full precision and is told its language.
    assert ("/opt/aicser-ai/khmer-asr", "km", "float32") in _FakeWhisper.calls
    # Live preview words stay on the fast model (no detection pass).
    assert _post(client, b"KM spoken", model="preview")["model"] == "base"


def test_text_to_speech_is_off_without_piper_or_voxcpm(load, monkeypatch):
    monkeypatch.setitem(sys.modules, "voxcpm", None)
    app = load()
    client = TestClient(app.app)
    r = client.post("/v1/audio/speech", json={"input": "សួស្តី"})
    assert r.status_code == 503 and "off" in r.json()["detail"]
    assert client.get("/health").json()["tts"] is False


def test_piper_tts_handles_general_speech_and_voxcpm_handles_khmer(load, monkeypatch):
    np = pytest.importorskip("numpy")
    used = []

    class _Voice:
        tts_model = types.SimpleNamespace(sample_rate=16000)

        @classmethod
        def from_pretrained(cls, name, load_denoiser=False):
            return cls()

        def generate(self, text, cfg_value, inference_timesteps):
            used.append(("voxcpm", text))
            return np.zeros(1600, dtype=np.float32)

    class _PiperVoice:
        @classmethod
        def load(cls, _path):
            return cls()

        def synthesize_wav(self, text, wav_file, syn_config=None):
            used.append(("piper", text))
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(22050)
            wav_file.writeframes(b"\x00\x00" * 100)

    app = load()
    monkeypatch.setitem(sys.modules, "voxcpm", types.SimpleNamespace(VoxCPM=_Voice))
    monkeypatch.setitem(sys.modules, "piper", types.SimpleNamespace())
    monkeypatch.setitem(sys.modules, "piper.voice", types.SimpleNamespace(PiperVoice=_PiperVoice))
    monkeypatch.setitem(sys.modules, "piper.config", types.SimpleNamespace(SynthesisConfig=lambda **kw: kw))
    monkeypatch.setitem(sys.modules, "piper.download_voices", types.SimpleNamespace(download_voice=lambda *_a: None))
    monkeypatch.setenv("PIPER_MODEL_PATH", __file__)  # exists on disk so download_voice is skipped
    client = TestClient(app.app)

    r_en = client.post("/v1/audio/speech", json={"input": "Hello world"})
    assert r_en.status_code == 200 and r_en.headers["content-type"] == "audio/wav"
    assert used[-1] == ("piper", "Hello world")

    r_km = client.post("/v1/audio/speech", json={"input": "សួស្តី  បង", "instructions": "a calm voice"})
    assert r_km.status_code == 200 and r_km.headers["content-type"] == "audio/wav"
    assert used[-1] == ("voxcpm", "(a calm voice)សួស្តី បង")

    assert client.post("/v1/audio/speech", json={"input": ""}).status_code == 400
    assert client.post("/v1/audio/speech", json={"input": "x" * 3000}).status_code == 413


def test_a_key_is_required_when_set(load):
    app = load(WHISPER_API_KEY="secret")
    client = TestClient(app.app)
    r = client.post("/v1/audio/transcriptions", files={"file": ("a.wav", b"EN", "audio/wav")})
    assert r.status_code == 401


def test_words_that_may_be_said_reach_whisper_as_its_prompt(load):
    app = load()
    client = TestClient(app.app)
    _FakeWhisper.prompts = []
    _post(client, b"EN...", prompt="Angkor Mart, Sokha Chan, Amount due.")
    _post(client, b"EN...", prompt="x" * 5000)
    _post(client, b"EN...")
    assert _FakeWhisper.prompts[0] == "Angkor Mart, Sokha Chan, Amount due."
    assert len(_FakeWhisper.prompts[1]) == app.MAX_PROMPT_CHARS  # longer only pushes out the words that matter
    assert _FakeWhisper.prompts[2] is None


def _krama_stubs(monkeypatch, installed=True):
    import importlib.machinery

    heard = []
    backend = types.SimpleNamespace(transcribe=lambda path: heard.append(path) or "សួស្តី", warm=lambda: None)
    khmer = types.ModuleType("khmer")
    khmer.backend = backend
    monkeypatch.setitem(sys.modules, "khmer", khmer)
    monkeypatch.setitem(sys.modules, "khmer.backend", backend)
    for name in ("torch", "transformers"):
        if installed:
            mod = types.ModuleType(name)
            mod.__spec__ = importlib.machinery.ModuleSpec(name, None)
            monkeypatch.setitem(sys.modules, name, mod)
        else:
            monkeypatch.setitem(sys.modules, name, None)
    return heard


def test_khmer_goes_to_krama_also_for_live_words(load, monkeypatch):
    heard = _krama_stubs(monkeypatch)
    app = load(KHMER_ENGINE="krama")
    client = TestClient(app.app)
    got = _post(client, b"KM...", language="km")
    assert (got["model"], got["text"], got["language"]) == ("aicser-llm-kh", "សួស្តី", "km")
    assert _post(client, b"KM...", language="km", model="preview")["model"] == "aicser-llm-kh"
    assert _post(client, b"EN...", language="en")["model"] == "large-v3-turbo"  # English stays with Whisper
    assert len(heard) == 2


def test_without_the_khmer_extra_khmer_falls_back_to_whisper(load, monkeypatch):
    _krama_stubs(monkeypatch, installed=False)
    app = load(KHMER_ENGINE="krama")
    assert app.KHMER_MODEL == ""
    assert _post(TestClient(app.app), b"KM...", language="km")["model"] == "large-v3-turbo"


def test_text_the_voice_cannot_read_is_refused_not_garbled(load, monkeypatch):
    app = load()
    monkeypatch.setattr(app, "_piper_available", lambda: True)
    monkeypatch.setattr(app, "_tts_available", lambda: False)
    monkeypatch.setattr(app, "_piper_wav", lambda text, speed: b"RIFF" + b"\x00" * 60)
    client = TestClient(app.app)
    khmer = client.post("/v1/audio/speech", json={"input": "ការលក់សរុបខែនេះគឺ ១២,៤០០ ដុល្លារ"})
    assert khmer.status_code == 422
    assert app.piper_speaks("Total sales were 12,400 dollars, mostly from ABA.")
    assert app.piper_speaks("Sales at Angkor Mart: សួស្តី")  # a Khmer word in an English sentence is still read


class _FakeTiny:
    """Stands in for tinyasr_engine.TinyASR: covers English and Khmer."""

    def __init__(self):
        self.calls = []

    def covers(self, lang):
        return lang in ("en", "km")

    def loaded(self):
        return ["en-km"]

    def transcribe(self, chunks, lang=None, words=(), preview=False):
        self.calls.append((lang, list(words), preview))
        return "សួស្តី", lang or "km"


def _with_tiny(app, monkeypatch):
    fake = _FakeTiny()
    monkeypatch.setitem(app._tiny, "engine", fake)
    monkeypatch.setattr(app, "ENGINE", "tinyasr")
    import tinyasr_engine

    monkeypatch.setattr(tinyasr_engine, "audio_chunks", lambda data: iter([data]))
    return fake


def test_tinyasr_writes_down_its_languages_live_words_too(load, monkeypatch):
    app = load()
    tiny = _with_tiny(app, monkeypatch)
    client = TestClient(app.app)
    out = _post(client, b"KM...", language="km-KH", words='["Angkor Mart", 3, "Sokha"]')
    assert (out["model"], out["text"], out["language"]) == ("tinyasr", "សួស្តី", "km")
    assert _post(client, b"??")["language"] == "km"  # none asked for: detected
    _post(client, b"EN...", language="en", model="preview", prompt="Angkor Mart, Amount due.")
    assert tiny.calls == [("km", ["Angkor Mart", "Sokha"], False), (None, [], False),
                          ("en", ["Angkor Mart", "Amount due"], True)]
    assert _FakeWhisper.calls == []  # Whisper isn't touched
    health = client.get("/health").json()
    assert health["tinyasr"] is True and health["tinyasr_loaded"] == ["en-km"]


def test_a_language_tinyasr_lacks_goes_to_whisper_or_back_to_the_app_server(load, monkeypatch):
    app = load()
    _with_tiny(app, monkeypatch)
    client = TestClient(app.app)
    assert _post(client, b"EN...", language="sw")["model"] == "large-v3-turbo"  # built with Whisper
    monkeypatch.setitem(sys.modules, "faster_whisper", None)  # built without
    r = client.post("/v1/audio/transcriptions", files={"file": ("a.wav", b"EN", "audio/wav")}, data={"language": "sw"})
    assert r.status_code == 422 and r.json()["detail"] == "No voice for this language here."


def test_an_install_that_chose_krama_keeps_it_for_khmer(load, monkeypatch):
    heard = _krama_stubs(monkeypatch)
    app = load(KHMER_ENGINE="krama")
    tiny = _with_tiny(app, monkeypatch)
    client = TestClient(app.app)
    assert _post(client, b"KM...", language="km")["model"] == "aicser-llm-kh"
    assert _post(client, b"EN...", language="en")["model"] == "tinyasr"
    assert len(heard) == 1 and tiny.calls == [("en", [], False)]


def test_a_failing_engine_says_so_plainly(load, monkeypatch):
    app = load()
    tiny = _with_tiny(app, monkeypatch)
    monkeypatch.setattr(tiny, "transcribe", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("en-km.tzf: bad magic")))
    r = TestClient(app.app).post("/v1/audio/transcriptions", files={"file": ("a.wav", b"EN", "audio/wav")},
                                 data={"language": "en"})
    assert r.status_code == 500 and r.json()["detail"] == "Speech to text failed."
