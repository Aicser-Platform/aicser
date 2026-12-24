"""Long documents get a table of contents the agent reads whole sections by (with pages to cite), and search
scores and reranks Khmer, Thai, Vietnamese… text as well as English. No database or model download needed."""

import types

from src.modules.knowledge import outline as O
from src.modules.knowledge.services import rag_retrieval_service as R


def _page(n, text, heading=None, kind=None):
    return types.SimpleNamespace(page_number=n, text=text, heading=heading, content_type=kind)


def test_khmer_pdf_headings_become_sections_with_page_ranges():
    pages = [_page(1, "ព្រះរាជាណាចក្រកម្ពុជា\nជំពូកទី១ បទប្បញ្ញត្តិទូទៅ\nមាត្រា ១ ច្បាប់នេះមានគោលបំណង…"),
             _page(2, "អត្ថបទបន្ត…"),
             _page(3, "ជំពូកទី២ ការងារ\nមាត្រា ៥ និយោជក…"),
             _page(4, "អត្ថបទ…"),
             _page(5, "ជំពូកទី៣ ការឈប់សម្រាក\nច្បាប់ឈប់សម្រាកប្រចាំឆ្នាំ…")]
    nodes = O.build_outline(pages, 5)
    titles = [n["title"] for n in nodes]
    assert titles[0].startswith("ជំពូកទី១") and any(t.startswith("មាត្រា ៥") for t in titles)
    leave = next(n for n in nodes if n["title"].startswith("ជំពូកទី៣"))
    assert (leave["start_page"], leave["end_page"]) == (5, 5)
    first = nodes[0]
    assert first["id"] == "s1" and first["start_page"] == 1 and first["end_page"] >= 1
    assert all(n["start_page"] <= n["end_page"] for n in nodes)


def test_numbered_english_headings_get_levels():
    pages = [_page(1, "1. Scope\ntext"), _page(2, "1.1 Definitions\ntext"), _page(3, "2. Payment Terms\ntext"),
             _page(4, "2.3.1 Late fees\ntext")]
    levels = {n["title"]: n["level"] for n in O.build_outline(pages, 4)}
    assert levels == {"1. Scope": 1, "1.1 Definitions": 2, "2. Payment Terms": 1, "2.3.1 Late fees": 3}


def test_word_documents_use_their_own_headings_and_tables_are_not_sections():
    secs = [types.SimpleNamespace(page_number=None, text="a", heading="Introduction", content_type=None),
            types.SimpleNamespace(page_number=None, text="|x|", heading="Table 1", content_type="table"),
            types.SimpleNamespace(page_number=None, text="b", heading="Pricing", content_type=None),
            types.SimpleNamespace(page_number=None, text="c", heading="Terms", content_type=None)]
    nodes = O.build_outline(secs, 0)
    assert [n["title"] for n in nodes] == ["Introduction", "Pricing", "Terms"]
    assert all(n["end_page"] is None for n in nodes)


def test_without_headings_pages_are_grouped():
    pages = [_page(n, "plain running text on this page, nothing that reads as a heading.") for n in range(1, 26)]
    nodes = O.build_outline(pages, 25)
    assert [(n["start_page"], n["end_page"]) for n in nodes][:3] == [(1, 11), (11, 21), (21, 25)]
    assert nodes[0]["title"] == "Pages 1–10"


def test_only_long_documents_get_an_outline():
    assert not O.needs_outline(3, 3) and O.needs_outline(40, 40) and O.needs_outline(0, 25)


def test_reading_a_section_marks_pages_and_drops_overlap():
    chunks = [{"content": "a\nb\nc", "chunk_index": 0, "metadata": {"page_number": 3}},
              {"content": "b\nc\nd", "chunk_index": 1, "metadata": {"page_number": 3}},  # overlaps "b\nc"
              {"content": "e", "chunk_index": 2, "metadata": {"page_number": 4}},
              {"content": "z", "chunk_index": 3, "metadata": {"page_number": 9}}]
    node = {"id": "s2", "start_page": 3, "end_page": 4}
    out = O.section_text(chunks, node, [node])
    assert out["text"] == "[page 3]\na\nb\nc\nd\n[page 4]\ne"
    part = O.section_text(chunks, node, [node], limit=5)
    assert part["text"] == "[page" and part["next_start"] == 5
    assert part["text"] + O.section_text(chunks, node, [node], start=5)["text"] == out["text"]


def test_reading_a_word_section_follows_its_heading():
    nodes = [{"id": "s1", "heading": "Intro", "start_page": None}, {"id": "s2", "heading": "Pricing", "start_page": None}]
    chunks = [{"content": "hello", "metadata": {"section_title": "Intro"}},
              {"content": "more intro", "metadata": {}},
              {"content": "$10", "metadata": {"section_title": "Pricing"}}]
    assert O.section_text(chunks, nodes[0], nodes)["text"] == "hello\nmore intro"


def test_keyword_score_works_without_spaces_between_words():
    q = "តើគោលការណ៍សងប្រាក់វិញជាអ្វី"  # what is the refund policy?
    assert R._keyword_score(q, "គោលការណ៍សងប្រាក់វិញ៖ អតិថិជនអាចស្នើសុំក្នុងរយៈពេល ៣០ ថ្ងៃ") > 0.5
    assert R._keyword_score(q, "ម៉ោងបើកការិយាល័យ ៨ ព្រឹក") < 0.1
    assert R._keyword_score("นโยบายการคืนเงิน", "นโยบายการคืนเงินภายใน 30 วัน") > 0.9
    assert R._keyword_score("chính sách hoàn tiền", "Chính sách hoàn tiền trong 30 ngày") == 1.0
    assert 0.5 < R._keyword_score("status of INV-41", "Invoice INV-41 is paid") < 1  # the code found, "status" not


def test_lexical_patterns_pick_specific_parts_and_escape_wildcards():
    pats = R._lexical_patterns("status of invoice INV-41 for Riverside")
    assert pats[0] == "%inv-41%" and "%riverside%" in pats
    assert R._lexical_patterns("what is it") == []
    assert R._lexical_patterns("50%_off_coupon")[-1] == "%coupon%"
    assert all(p.count("%") == 2 for p in R._lexical_patterns("តើគោលការណ៍សងប្រាក់វិញជាអ្វី"))


def test_non_english_searches_use_the_multilingual_reranker(monkeypatch):
    chunk = lambda t: types.SimpleNamespace(content=t)  # noqa: E731
    english = R._rerank_model_for("refund policy", [chunk("Refunds within 30 days")])
    khmer = R._rerank_model_for("គោលការណ៍សងប្រាក់វិញ", [chunk("Refunds within 30 days")])
    khmer_docs = R._rerank_model_for("refund policy", [chunk("គោលការណ៍សងប្រាក់វិញ")])
    assert english == R.RAG_RERANK_CROSS_ENCODER_MODEL
    assert khmer == khmer_docs == R.RAG_RERANK_MULTILINGUAL_MODEL != english
    monkeypatch.setattr(R, "RAG_RERANK_MULTILINGUAL_MODEL", "")
    assert R._rerank_model_for("គោលការណ៍", []) == R.RAG_RERANK_CROSS_ENCODER_MODEL


def test_document_lists_carry_an_outline_count_not_the_outline():
    from src.modules.knowledge.router import _list_metadata

    meta = {"page_count": 80, "outline": [{"id": "s1"}, {"id": "s2"}]}
    assert _list_metadata(meta) == {"page_count": 80, "outline_sections": 2}
    assert _list_metadata({"page_count": 2}) == {"page_count": 2} and _list_metadata(None) is None
