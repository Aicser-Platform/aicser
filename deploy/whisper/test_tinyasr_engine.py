"""TinyASR engine: packs, text, audio, checked downloads, and (with the library and models given) a real recording."""

import gzip
import hashlib
import io
import os
import wave
from pathlib import Path

import pytest

import tinyasr_engine as T


def test_every_language_has_one_pack_and_english_goes_with_khmer():
    assert T.pack_for("en-US") == "en-km" and T.pack_for("km_KH") == "en-km"
    assert T.pack_for("pt") == "en-es-it-pt" and T.pack_for("de") == "fr-de"
    assert T.pack_for("xx") is None and T.pack_for("") is None and T.pack_for(None) is None
    assert len(T.PACKS) == 38 and all(len(sha) == 64 and size > 0 for sha, size in T.PACKS.values())
    langs = T.all_languages()
    assert len(langs) == len(set(langs)) and {"en", "km", "th", "vi", "zh", "ja"} <= set(langs)


def test_words_join_as_written_and_hints_are_short_and_unique():
    pieces = [[{"text": "Hello,"}, {"text": "world"}], [{"text": "!", "join": True}, {"text": "សួស្តី"}]]
    assert T.text_of(pieces) == "Hello, world! សួស្តី"
    assert T.text_of([]) == ""
    assert T.phrases(["Angkor  Mart", "", "Angkor Mart", "Sokha"]) == "Angkor Mart, Sokha"
    assert T.phrases(str(i) for i in range(500)).count(",") == T.MAX_PHRASES - 1


def _wav(samples, rate=16000, channels=1):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(int(s).to_bytes(2, "little", signed=True) for s in samples))
    return buf.getvalue()


def test_16k_wav_needs_no_decoder_and_other_audio_is_resampled():
    np = pytest.importorskip("numpy")
    chunks = list(T.audio_chunks(_wav([0, 16384, -32768] * 10)))
    assert len(chunks) == 1 and chunks[0].dtype == np.float32 and chunks[0][1] == 0.5 and chunks[0][2] == -1.0
    pytest.importorskip("av")
    resampled = np.concatenate(list(T.audio_chunks(_wav([0] * 44100, rate=44100, channels=1))))
    assert abs(len(resampled) - 16000) < 200


def test_a_download_is_used_only_when_its_checksum_matches(tmp_path, monkeypatch):
    payload = b"model bytes"
    packed = gzip.compress(payload)

    def serve(url, timeout=0):
        return io.BytesIO(packed)

    monkeypatch.setattr(T.urllib.request, "urlopen", serve)
    good = hashlib.sha256(packed).hexdigest()
    T._fetch("m.bin", good, len(packed), tmp_path / "m.bin")
    assert (tmp_path / "m.bin").read_bytes() == payload
    with pytest.raises(ValueError, match="checksum"):
        T._fetch("n.bin", "0" * 64, len(packed), tmp_path / "n.bin")
    assert sorted(p.name for p in tmp_path.iterdir()) == ["m.bin"]  # nothing partial left behind


def test_built_in_packs_come_first_and_no_download_means_none(tmp_path):
    bundled, home = tmp_path / "opt", tmp_path / "home"
    bundled.mkdir()
    (bundled / "en-km.tzf").write_bytes(b"x")
    files = T.Files(home, bundled, download=False)
    assert files.pack("en-km") == bundled / "en-km.tzf"
    assert not files.has("vi.tzf")
    with pytest.raises(FileNotFoundError):
        files.pack("vi")


LIB, MODELS, AUDIO = (os.getenv(k, "") for k in ("TINYASR_TEST_LIB", "TINYASR_TEST_MODELS", "TINYASR_TEST_AUDIO"))


@pytest.mark.skipif(not (LIB and MODELS and AUDIO), reason="TINYASR_TEST_LIB, _MODELS and _AUDIO not given")
def test_a_real_khmer_recording_is_written_down():
    files = T.Files(Path(MODELS), None, download=False)
    engine = T.TinyASR(LIB, files, threads=2, languages=["en", "km"])
    data = Path(AUDIO).read_bytes()
    asked, heard = engine.transcribe(T.audio_chunks(data), "km")
    detected, lang = engine.transcribe(T.audio_chunks(data), None, ["គាត់"])
    assert heard == "km" and lang == "km" and len(asked) > 20
    assert any("\u1780" <= ch <= "\u17ff" for ch in detected)
    assert engine.loaded() == ["en-km"]
