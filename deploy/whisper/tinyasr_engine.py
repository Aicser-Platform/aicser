"""Speech to text with TinyASR (tinyasr-src/, built into libtinyasr.so), on this install's CPU.

One recognizer per language pack (~30 MB, en-km: English and Khmer), loaded when first needed. Each file is pinned to
one upstream commit and checked against its SHA-256 before use; packs built into the image need no network at all.
The spoken language is detected among a pack's languages, or among all of them when none is asked for.
"""

from __future__ import annotations

import ctypes
import gzip
import hashlib
import io
import json
import logging
import os
import shutil
import threading
import urllib.request
import wave
from collections import OrderedDict
from pathlib import Path
from typing import Dict, Iterable, Iterator, List, Optional, Tuple

logger = logging.getLogger(__name__)

COMMIT = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84"
BASE = os.getenv("TINYASR_BASE_URL", f"https://raw.githubusercontent.com/dkaraush/tinyasr/{COMMIT}/models").rstrip("/")
RATE = 16000
BEAM = 4  # TinyASR's default beam for the full-context pass
PREVIEW_BEAM = 1  # live words while someone is still speaking: greedy, fastest
CONTEXT_SCORE = 1.3
MAX_PHRASES = 200
LID_SECONDS = 60  # the detector hears the first 30 s of speech: a minute of audio is enough
CHUNK = RATE * 30

# (gzipped SHA-256, gzipped size) of each file at COMMIT.
VAD = ("silero_vad.onnx", "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13", 1936861)
LID = ("tinylid.bin", "3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79", 3878012)
PACKS: Dict[str, Tuple[str, int]] = {
    "am": ("51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827", 36730123),
    "ar": ("5fe1ead077de58c3ad899b9ca8f25bf64797872ca8f8a380d41a8ed927e8cbb4", 31288207),
    "be": ("550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744", 36771925),
    "bg-sr-hr-bs-sl-mk": ("633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9", 36792926),
    "bn": ("acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791", 35834382),
    "el": ("d3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361", 35845004),
    "en-es-it-pt": ("7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20", 32201841),
    "en-fa": ("026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411", 30111631),
    "en-km": ("3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590", 30127841),
    "en-ru-uk": ("5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53", 33400935),
    "fa": ("aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514", 35815700),
    "fr-de": ("bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226", 32274593),
    "gu-bn-pa-si-or-as": ("5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d", 38290793),
    "he": ("dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365", 37799563),
    "hi-mr-ur": ("5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840", 31845599),
    "hu-fi-et": ("1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353", 37774766),
    "id-ms": ("6182c427226c7ac59e92690fb86cde8414eba8ecb41af1d048bfb19d0e552756", 31307751),
    "ja": ("a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7", 38764152),
    "ka-hy": ("28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b", 36813389),
    "kk-ky": ("8cebf29c2f128fbbeed46a93681f47303dc80d0418a723671ba56fe2c2da1f06", 37766871),
    "ko": ("90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0", 37771646),
    "ku": ("9036cad19914bbdef6e57e75632c397bfea8a38fa2c247ac07098deb73e4b04a", 36787172),
    "lt-lv": ("908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991", 36807639),
    "mn": ("4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295", 36715471),
    "my": ("d0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce", 35838550),
    "nl-sv-no-da-is-af": ("f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234", 38278216),
    "pl-cs-sk": ("571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849", 31813790),
    "ro-sq": ("3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91", 36809390),
    "ta-te-kn-ml": ("650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853", 38749394),
    "tg": ("33eaf337b15c98673606e8865be06aa5847c329aed16fd623ac80cdf46592785", 36742404),
    "th-lo": ("eb8454822468b5d6b84846cd51ad92b1714278d435cefb818f8b43de68916e5c", 36804890),
    "tk": ("17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967", 36778359),
    "tr-az": ("84120b4649fa4d0d44888ef149d03cac9e4cdfd895d3dd17739f07cc63c85f67", 31313514),
    "tt-ba": ("ef115fb5378a2dfed47504c39383fb64a57561fdc417044e1732a2959b7feb7c", 37754690),
    "uz": ("525696fb30a35ca5adb5615faec55553f451b9c2aa5401b33fa15bec2ae833b6", 34192850),
    "vi": ("3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb", 36794081),
    "yue": ("8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e", 39728127),
    "zh": ("5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea", 37248441),
}
# English is in several packs: English with Khmer is the one for this product's people.
PREFERRED = {"en": "en-km"}


def pack_languages(pack: str) -> List[str]:
    return pack.split("-")


def all_languages() -> List[str]:
    seen: List[str] = []
    for pack in PACKS:
        seen += [lang for lang in pack_languages(pack) if lang not in seen]
    return seen


def base_language(lang: Optional[str]) -> str:
    return (lang or "").replace("_", "-").split("-")[0].strip().lower()


def pack_for(lang: Optional[str]) -> Optional[str]:
    code = base_language(lang)
    if not code:
        return None
    if code in PREFERRED:
        return PREFERRED[code]
    return next((p for p in PACKS if code in pack_languages(p)), None)


def text_of(pieces: Iterable[List[dict]]) -> str:
    """The words of the decoded pieces as text: a space before each, except a joined one."""
    text = ""
    for words in pieces:
        for w in words:
            piece = str(w.get("text") or "")
            if not w.get("join") and text and piece:
                text += " "
            text += piece
    return text.strip()


def phrases(words: Iterable[str]) -> str:
    """Words that may be said, as TinyASR's context text."""
    out: List[str] = []
    for w in words:
        w = " ".join(str(w or "").split())
        if w and w not in out:
            out.append(w)
        if len(out) >= MAX_PHRASES:
            break
    return ", ".join(out)


# ── Audio ──────────────────────────────────────────────────────────────────────────────────────────────

def _wav_chunks(data: bytes):
    """16-bit PCM WAV at 16 kHz mono without a decoder; None for anything else."""
    import numpy as np

    try:
        with wave.open(io.BytesIO(data)) as w:
            if w.getsampwidth() != 2 or w.getframerate() != RATE or w.getnchannels() != 1:
                return None
            frames = w.readframes(w.getnframes())
    except (wave.Error, EOFError):
        return None
    pcm = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
    return (pcm[i:i + CHUNK] for i in range(0, len(pcm), CHUNK))


def audio_chunks(data: bytes) -> Iterator["object"]:
    """Any audio (WAV, WebM, Ogg, MP3, M4A…) as 16 kHz mono float chunks, decoded as it goes."""
    import numpy as np

    fast = _wav_chunks(data)
    if fast is not None:
        yield from fast
        return
    import av

    with av.open(io.BytesIO(data)) as container:
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            return
        resampler = av.AudioResampler(format="flt", layout="mono", rate=RATE)
        pending: List[object] = []
        size = 0
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                pending.append(out.to_ndarray().reshape(-1))
                size += pending[-1].shape[0]
            if size >= CHUNK:
                yield np.concatenate(pending).astype(np.float32, copy=False)
                pending, size = [], 0
        for out in resampler.resample(None):
            pending.append(out.to_ndarray().reshape(-1))
        if pending:
            yield np.concatenate(pending).astype(np.float32, copy=False)


# ── Model files ────────────────────────────────────────────────────────────────────────────────────────

def _fetch(name: str, sha256: str, size: int, dest: Path) -> None:
    """Downloads name.gz, checks it and writes it unpacked to dest (never a partial or unchecked file)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    gz = dest.parent / f".{name}.gz.part"
    raw = dest.parent / f".{name}.part"
    digest = hashlib.sha256()
    try:
        with urllib.request.urlopen(f"{BASE}/{name}.gz", timeout=60) as response, open(gz, "wb") as out:
            for block in iter(lambda: response.read(1 << 20), b""):
                digest.update(block)
                out.write(block)
        if gz.stat().st_size != size or digest.hexdigest() != sha256:
            raise ValueError(f"{name}: checksum")
        with gzip.open(gz, "rb") as src, open(raw, "wb") as out:
            shutil.copyfileobj(src, out, 1 << 20)
        os.replace(raw, dest)
    finally:
        for leftover in (gz, raw):
            leftover.unlink(missing_ok=True)


class Files:
    """Where the model files are: built into the image (read-only) first, then the downloads folder."""

    def __init__(self, home: Path, bundled: Optional[Path], download: bool):
        self.home, self.bundled, self.download = home, bundled, download
        self._lock = threading.Lock()

    def _find(self, name: str) -> Optional[Path]:
        for folder in (self.bundled, self.home):
            if folder and (folder / name).is_file():
                return folder / name
        return None

    def has(self, name: str) -> bool:
        return self._find(name) is not None or self.download

    def get(self, name: str, sha256: str, size: int) -> Path:
        found = self._find(name)
        if found:
            return found
        if not self.download:
            raise FileNotFoundError(name)
        with self._lock:
            found = self._find(name)
            if found:
                return found
            logger.info("Downloading %s", name)
            _fetch(name, sha256, size, self.home / name)
            return self.home / name

    def pack(self, pack: str) -> Path:
        sha256, size = PACKS[pack]
        return self.get(f"{pack}.tzf", sha256, size)

    def vad(self) -> Path:
        return self.get(*VAD)

    def lid(self) -> Path:
        return self.get(*LID)


# ── Library ────────────────────────────────────────────────────────────────────────────────────────────

def _bind(path: str) -> ctypes.CDLL:
    lib = ctypes.CDLL(path)
    p, s, u32, f32, i32 = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32, ctypes.c_float, ctypes.c_int32
    size_t, fp = ctypes.c_size_t, ctypes.POINTER(ctypes.c_float)
    sig = {
        "tinyasr_load_file": ([s, s, s, size_t], p),
        "tinyasr_free": ([p], None),
        "tinyasr_set_threads": ([p, u32], None),
        "tinyasr_lang_count": ([p], u32),
        "tinyasr_lang": ([p, u32], s),
        "tinyasr_file_new": ([p, s, u32, s, size_t], p),
        "tinyasr_file_set_context": ([p, s, s, s, f32], None),
        "tinyasr_file_push": ([p, fp, size_t], None),
        "tinyasr_file_finish": ([p], None),
        "tinyasr_file_next": ([p], s),
        "tinyasr_file_free": ([p], None),
        "tinylid_load": ([s, size_t], p),
        "tinylid_free": ([p], None),
        "tinylid_set_vad": ([p, s, size_t], i32),
        "tinylid_set_threads": ([p, u32], None),
        "tinylid_detect": ([p, fp, size_t, s, s, size_t, fp], i32),
    }
    for name, (args, res) in sig.items():
        fn = getattr(lib, name)
        fn.argtypes, fn.restype = args, res
    return lib


def _floats(pcm) -> Tuple[object, int]:
    import numpy as np

    arr = np.ascontiguousarray(pcm, dtype=np.float32)
    return arr.ctypes.data_as(ctypes.POINTER(ctypes.c_float)), arr.shape[0]


class _Loaded:
    def __init__(self, handle: int, langs: List[str]):
        self.handle, self.langs, self.users = handle, langs, 0


class TinyASR:
    """Loaded packs (at most max_packs, least recently used one freed first) and the language detector."""

    def __init__(self, lib_path: str, files: Files, threads: int = 2, max_packs: int = 2,
                 languages: Optional[List[str]] = None):
        self.lib = _bind(lib_path)
        self.files, self.threads, self.max_packs = files, max(1, threads), max(1, max_packs)
        self.languages = [base_language(x) for x in (languages or []) if pack_for(x)] or all_languages()
        self._packs: "OrderedDict[str, _Loaded]" = OrderedDict()
        self._lid = 0
        self._lock = threading.Condition()

    def covers(self, lang: Optional[str]) -> bool:
        pack = pack_for(lang)
        return bool(pack) and base_language(lang) in self.languages and self.files.has(f"{pack}.tzf")

    def loaded(self) -> List[str]:
        return list(self._packs)

    def _load_lid(self) -> int:
        if not self._lid:
            vad = self.files.vad().read_bytes()
            model = self.files.lid().read_bytes()
            lid = self.lib.tinylid_load(model, len(model))
            if not lid or self.lib.tinylid_set_vad(lid, vad, len(vad)) != 0:
                if lid:
                    self.lib.tinylid_free(lid)
                raise RuntimeError("language detector didn't load")
            self.lib.tinylid_set_threads(lid, self.threads)
            self._lid = lid
        return self._lid

    def _acquire(self, pack: str) -> _Loaded:
        with self._lock:
            loaded = self._packs.get(pack)
            if loaded is None:
                asr, vad = self.files.pack(pack), self.files.vad()
                err = ctypes.create_string_buffer(512)
                handle = self.lib.tinyasr_load_file(str(asr).encode(), str(vad).encode(), err, 512)
                if not handle:
                    raise RuntimeError(f"{pack} didn't load: {err.value.decode(errors='replace')}")
                self.lib.tinyasr_set_threads(handle, self.threads)
                count = self.lib.tinyasr_lang_count(handle)
                langs = [self.lib.tinyasr_lang(handle, i).decode() for i in range(count)]
                loaded = self._packs[pack] = _Loaded(handle, langs)
                self._evict()
            self._packs.move_to_end(pack)
            loaded.users += 1
            return loaded

    def _release(self, loaded: _Loaded) -> None:
        with self._lock:
            loaded.users -= 1
            self._evict()

    def _evict(self) -> None:
        while len(self._packs) > self.max_packs:
            idle = next((k for k, v in self._packs.items() if v.users == 0), None)
            if idle is None:
                return
            self.lib.tinyasr_free(self._packs.pop(idle).handle)

    def preload(self, packs: Iterable[str]) -> None:
        for pack in packs:
            if pack in PACKS:
                self._release(self._acquire(pack))
        if any(len(pack_languages(p)) > 1 for p in packs) or not packs:
            with self._lock:
                self._load_lid()

    def detect(self, pcm, candidates: List[str]) -> Optional[str]:
        if len(candidates) == 1:
            return candidates[0]
        with self._lock:
            lid = self._load_lid()
        ptr, n = _floats(pcm)
        out = ctypes.create_string_buffer(32)
        if self.lib.tinylid_detect(lid, ptr, n, ",".join(candidates).encode(), out, 32, None) == 1:
            return out.value.decode() or None
        return None

    def transcribe(self, chunks: Iterable[object], lang: Optional[str] = None, words: Iterable[str] = (),
                   preview: bool = False) -> Tuple[str, Optional[str]]:
        """Text and the language heard. lang: the one asked for (its pack's languages are still told apart),
        or None to pick among all this install's languages."""
        import numpy as np

        it = iter(chunks)
        head: List[object] = []
        size = 0
        for chunk in it:
            head.append(chunk)
            size += len(chunk)
            if size >= RATE * LID_SECONDS:
                break
        if not size:
            return "", base_language(lang) or None
        start = np.concatenate(head)
        pack = pack_for(lang)
        spoken = self.detect(start, pack_languages(pack) if pack else self.languages)
        if not pack:
            pack = pack_for(spoken)
            if not pack:
                return "", None
        loaded = self._acquire(pack)
        try:
            code = next((c for c in loaded.langs if base_language(c) == base_language(spoken)), None) \
                or next((c for c in loaded.langs if base_language(c) == base_language(lang)), loaded.langs[0])
            err = ctypes.create_string_buffer(512)
            f = self.lib.tinyasr_file_new(loaded.handle, code.encode(), PREVIEW_BEAM if preview else BEAM, err, 512)
            if not f:
                raise RuntimeError(err.value.decode(errors="replace"))
            pieces: List[List[dict]] = []
            try:
                hints = phrases(words)
                if hints:
                    self.lib.tinyasr_file_set_context(f, None, hints.encode(), None, CONTEXT_SCORE)

                def drain() -> None:
                    while True:
                        piece = self.lib.tinyasr_file_next(f)
                        if not piece:
                            return
                        pieces.append(json.loads(piece.decode()))

                for chunk in (start, *it):
                    ptr, n = _floats(chunk)
                    self.lib.tinyasr_file_push(f, ptr, n)
                    drain()
                self.lib.tinyasr_file_finish(f)
                drain()
            finally:
                self.lib.tinyasr_file_free(f)
            return text_of(pieces), base_language(code)
        finally:
            self._release(loaded)


def fetch_main(argv: List[str]) -> None:
    """`python tinyasr_engine.py DIR PACK...`: downloads and checks packs (plus the VAD and detector) into DIR."""
    files = Files(Path(argv[0]), None, True)
    files.vad()
    files.lid()
    for pack in argv[1:]:
        if pack not in PACKS:
            raise SystemExit(f"unknown pack {pack}")
        files.pack(pack)


if __name__ == "__main__":
    import sys

    logging.basicConfig(level=logging.INFO)
    fetch_main(sys.argv[1:])
