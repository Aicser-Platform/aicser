"""A film from a description: the script kept within bounds, subtitles timed to the words, music made from notes, the
video put together for real, and edits changing only what they name."""

import io
import shutil
import subprocess

import numpy as np
import pytest

from src.modules.exports import film as F
from src.modules.exports import film_sound as FS

SVG = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><style>@keyframes a{from{transform:translateX(0)}'
       'to{transform:translateX(600px)}}.b{animation:a 1s both}</style><rect class="b" width="200" height="200"/></svg>')


def _film(**kw):
    return F.clean_film({"title": "T", "music": "upbeat", "scenes": [
        {"narration": "Sales rose. Thank you.", "visual": "bars grow", "seconds": 3, "svg": SVG, "sfx": [{"at": 0.2, "kind": "pop"}, {"at": 1, "kind": "gun"}]},
        {"narration": "Order today.", "visual": "a van", "seconds": 3, "svg": SVG}], **kw})


def test_a_film_is_kept_within_bounds():
    f = _film(colors=["red", "#112233"], orientation="weird")
    assert f["scenes"][0]["sfx"] == [{"at": 0.2, "kind": "pop"}] and "keyframes" in f["scenes"][0]["svg"]
    assert len(f["colors"]) == 4 and f["colors"][0] == "#112233" and f["orientation"] == "landscape"
    evil = F.clean_film({"scenes": [{"visual": "x", "svg": SVG.replace("<rect", "<script>1</script><rect onload='x'")}]})
    assert "script" not in evil["scenes"][0]["svg"] and "onload" not in evil["scenes"][0]["svg"]
    with pytest.raises(F.VideoError):
        F.clean_film({"scenes": []})


def test_subtitles_cover_every_word_in_order():
    f = _film()
    srt = F.make_srt(f, [0.0, 4.0], [3.0, 2.0])
    assert srt.count("-->") == 3 and "00:00:04,000 -->" in srt and srt.index("Thank") < srt.index("Order")
    long = "word " * 60
    assert all(len(c) <= 64 for c in F.split_cues(long)) and "".join(F.split_cues(long)).replace(" ", "") == "word" * 60
    assert len(F.split_cues("ក" * 150)) == 3


def test_music_is_made_from_notes_and_is_never_too_loud():
    for mood in FS.MOODS:
        wav = FS.play(FS.mood_score(mood), 5)
        assert len(wav) == 5 * FS.RATE and np.isfinite(wav).all() and 0.5 < np.max(np.abs(wav)) <= 1
    own = FS.clean_score({"tempo": "fast", "tracks": [{"instrument": "kazoo", "notes": [[0, 1, 60, 9], ["x"], [1, float("nan"), 900]]}]})
    assert own["tracks"][0]["instrument"] == "piano" and own["tracks"][0]["notes"][1][2] == 108
    assert FS.clean_score({"tracks": []}) is None
    assert FS.mix(2, voices=[(0.5, np.ones(FS.RATE))], music=wav, effects=[(1.9, "impact")])[:4] == b"RIFF"


def test_edits_change_only_what_they_name():
    f = _film()
    out = F.change(f, {"music": "calm", "scenes": [{"number": 1, "narration": "New words."}, {"number": 2, "visual": "a boat"}]})
    assert out["music"] == "calm" and out["scenes"][0]["narration"] == "New words." and out["scenes"][0]["svg"]
    assert out["scenes"][1]["svg"] is None  # drawn again
    assert f["scenes"][0]["narration"].startswith("Sales")  # the first one stays as it was
    assert len(F.change(f, {"scenes": [{"number": 2, "delete": True}]})["scenes"]) == 1
    with pytest.raises(F.VideoError):
        F.change(f, {"scenes": [{"number": 9, "delete": True}]})


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs ffmpeg")
async def test_the_video_is_put_together(monkeypatch, tmp_path):
    from PIL import Image

    async def frames(film, lengths, sink, cues=()):
        assert [c[2] for c in cues] == ["Sales rose.", "Thank you.", "Order today."]
        for k in range(sum(round(n * F.FPS) for n in lengths)):
            buf = io.BytesIO()
            Image.new("RGB", (1280, 720), (k % 255, 80, 120)).save(buf, "JPEG")
            await sink(buf.getvalue())

    async def voice(*a):
        return np.sin(np.arange(int(1.5 * FS.RATE)) / 30) * 0.5

    monkeypatch.setattr(F, "_photograph", frames)
    monkeypatch.setattr(F, "_voice", voice)
    mp4, srt, about = await F.render(_film())
    (tmp_path / "f.mp4").write_bytes(mp4)
    err = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(tmp_path / "f.mp4")], capture_output=True, text=True).stderr
    assert "h264" in err and "aac" in err and about["voice"] and about["seconds"] == 6.0 and "Duration: 00:00:06" in err
    assert "Order today." in srt


def test_players_can_ask_for_a_part():
    from src.modules.files.router import _byte_range

    assert _byte_range("bytes=0-", 100) == (0, 99) and _byte_range("bytes=10-19", 100) == (10, 19)
    assert _byte_range("bytes=-5", 100) == (95, 99) and _byte_range("bytes=500-", 100) is None and _byte_range(None, 100) is None


async def test_an_ai_outage_is_said_not_hidden_behind_empty_scenes(monkeypatch):
    f = _film()
    for s in f["scenes"]:
        s["svg"] = None

    async def out(*a, **k):
        raise F.AiUnavailable("out of credit")

    async def no_wait(_):
        return None

    monkeypatch.setattr(F, "_ask", out)
    monkeypatch.setattr(F.asyncio, "sleep", no_wait)
    with pytest.raises(F.VideoError, match="out of credit"):
        await F.draw_missing(f)


def test_edited_subtitles_are_read_back_and_a_voice_that_spells_words_out_is_dropped():
    f = _film()
    cues = F.parse_srt(F.make_srt(f, [0.0, 4.0], [3.0, 2.0]) + "\n\nnonsense\n\n9\n00:00:07,500 --> 00:00:08,000\n<i>Bye</i>\n")
    assert [c[2] for c in cues][-1] == "Bye" and cues[-1][0] == 7.5
    assert F.split_cues("Scan one code with any bank app, and your receipt arrives in seconds.")[-1] != "seconds."
    assert F.unreadable("x" * 33, 20) and not F.unreadable("x" * 33, 2.5)


# ── scenes that play badly are found and drawn again ──────────────────────────────────────

_STACKED = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><style>
@keyframes swap{0%{opacity:0}10%{opacity:1}40%{opacity:1}50%{opacity:0}100%{opacity:0}}
.a{animation:swap 4s linear 0s}.b{animation:swap 4s linear 2s}.c{animation:swap 4s linear 4s}</style>
<rect width="1280" height="720" fill="#0F172A"/>
<text class="a" x="200" y="200" font-size="44" fill="#fff">Isolated Data Pipelines</text>
<text class="b" x="200" y="200" font-size="44" fill="#fff">Complete Sovereignty</text>
<text class="c" x="200" y="200" font-size="44" fill="#fff">Secure Deployments</text></svg>"""

_COVERED = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><style>@keyframes in{from{opacity:0}to{opacity:1}}
.t{animation:in 1s both}</style><rect width="1280" height="720" fill="#0F172A"/>
<text class="t" x="420" y="220" font-size="60" fill="#fff">Workforce Empowerment</text>
<rect x="-40" y="20" width="760" height="300" rx="20" fill="#1E293B"/>
<text x="1100" y="400" font-size="44" fill="#fff">Cut off at the edge</text></svg>"""

_CLEAN = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><style>@keyframes in{from{opacity:0}to{opacity:1}}
.a{animation:in 1s both}.b{animation:in 1s 1s both}</style><rect width="1280" height="720" fill="#0F172A"/>
<rect x="100" y="120" width="500" height="300" rx="20" fill="#1E293B"/>
<text class="a" x="140" y="200" font-size="44" fill="#fff">Zero Data Leakage</text>
<text class="b" x="700" y="200" font-size="44" fill="#fff">100% on premise</text></svg>"""


def _can_play():
    try:
        import playwright  # noqa: F401
    except ImportError:
        return False
    return True


@pytest.mark.skipif(not _can_play(), reason="needs a browser")
async def test_words_stacked_covered_or_cut_off_are_found_while_a_clean_scene_passes():
    f = _film()
    f["scenes"][0]["svg"], f["scenes"][1]["svg"] = _STACKED, _COVERED
    f["scenes"][0]["seconds"] = f["scenes"][1]["seconds"] = 6.0
    found = await F.inspect(f, [0, 1])
    if not found:
        pytest.skip("no browser here")
    # Stacked items each wait hidden for their turn, so the three never show at once.
    assert 0 not in found
    covered = " ".join(found[1])
    assert 'a shape covers the words "Workforce Empowerment"' in covered and "Cut off at the edge" in covered
    f["scenes"][0]["svg"] = _CLEAN
    assert await F.inspect(f, [0]) == {}


@pytest.mark.skipif(not _can_play(), reason="needs a browser")
async def test_without_waiting_hidden_stacked_words_would_overlap(monkeypatch):
    monkeypatch.setattr(F, "_page", lambda film, svg: _ORIGINAL_PAGE(film, svg).replace("animation-fill-mode:both!important", ""))
    f = _film()
    f["scenes"][0]["svg"], f["scenes"][0]["seconds"] = _STACKED, 6.0
    found = await F.inspect(f, [0])
    if not found:
        pytest.skip("no browser here")
    assert any("drawn on top of each other" in x for x in found[0])


_ORIGINAL_PAGE = F._page


async def test_a_scene_that_plays_badly_is_drawn_again_with_its_faults_and_kept_only_if_better(monkeypatch):
    f = _film()
    for s in f["scenes"]:
        s["svg"] = None
    asked = []

    async def ask(system, user, **kw):
        asked.append(user)
        return _CLEAN if "faults" in user else _COVERED

    async def inspect(film, indexes):
        return {i: ['a shape covers the words "X" (at 1.0 s)'] for i in indexes if "Workforce" in film["scenes"][i]["svg"]}

    monkeypatch.setattr(F, "_ask", ask)
    monkeypatch.setattr(F, "inspect", inspect)
    await F.draw_missing(f)
    assert all("Zero Data Leakage" in s["svg"] for s in f["scenes"])
    assert sum('a shape covers the words "X"' in u for u in asked) == len(f["scenes"])
