"""The OCR bench's pages and score, without a browser or an OCR engine."""

from src.shared.ocr import bench


def test_pages_are_the_same_every_run_and_cover_every_kind_language_and_condition():
    a, b = bench.pages(36), bench.pages(36)
    assert [p.truth for p in a] == [p.truth for p in b]
    assert {(p.kind, p.lang, p.degraded) for p in a} == {(k, l, d) for k in bench.KINDS for l in bench.LANGS for d in (False, True)}
    km = next(p for p in a if p.lang == "km")
    assert any(bench._is_khmer(c) for c in km.truth) and km.font in bench.KHMER_FONTS


def test_character_error_rate_ignores_spacing_and_splits_by_script():
    truth = "Total ១២.៥០ ផ្សារ"
    assert bench.cer(truth, "Total១២.៥០ផ្សារ") == 0.0
    assert bench.cer(truth, "Total 12.50") > 0.4
    assert bench.cer(truth, "Total 12.50", "khmer") == 1.0  # Khmer digits read as Western ones: all Khmer wrong
    assert bench.cer(truth, "", "khmer") == 1.0
    assert bench.cer("abc", "abc", "khmer") is None


def test_markdown_table_syntax_is_layout_not_an_error():
    truth = "Rice 3 4.50\nTea 1 2.00"
    md = "| Rice | 3 | 4.50 |\n|---|---|---|\n| **Tea** | 1 | 2.00 |"
    assert bench.cer(truth, md) == 0.0
