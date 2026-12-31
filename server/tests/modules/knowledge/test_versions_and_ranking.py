"""Which edition is current, and the final order: the text's order fused with the graph's links and currentness."""

from types import SimpleNamespace

from src.modules.knowledge import ranking as R
from src.modules.knowledge import versions as V


def test_editions_are_told_apart_by_their_names_not_upload_time():
    assert V.stem("Travel Policy 2023.pdf") == V.stem("travel_policy_2025_final.docx") == "travel policy"
    assert V.same_document("Travel Policy 2023.pdf", "Travel Policy 2025.pdf")
    assert not V.same_document("Travel Policy 2025.pdf", "Expense Policy 2025.pdf")
    assert not V.same_document("Q1.pdf", "Q1 2025.pdf")  # too short a name to say they are one document
    assert V.newer("Travel Policy 2023.pdf", "Travel Policy 2025.pdf") == "b"
    assert V.newer("Handbook v2.pdf", "Handbook v10.pdf") == "b"
    assert V.newer("Handbook.pdf", "Handbook (1).pdf") is None  # the names can't tell: a person decides
    assert V.edition("Prices 2024-03-01.xlsx") == (2024, None)


def _chunk(cid, doc, meta=None):
    return SimpleNamespace(chunk_id=cid, document_id=doc, metadata=meta, score=0.5)


def test_the_graph_lifts_a_near_tie_and_the_current_edition_wins():
    old = {"version": {"replaced_by": "d25", "replaced_by_name": "Travel Policy 2025.pdf", "how": "read"}}
    chunks = [_chunk("c23", "d23", old), _chunk("c25", "d25"), _chunk("cx", "dx")]
    out = R.fuse(chunks, {"d25": 1.0})
    assert [c.chunk_id for c in out][0] == "c25"
    older = next(c for c in out if c.chunk_id == "c23")
    assert older.metadata["older_version"] and older.metadata["replaced_by_name"] == "Travel Policy 2025.pdf"
    assert [c.chunk_id for c in out][-1] == "c23"


def test_without_graph_or_versions_the_text_order_stands():
    chunks = [_chunk("a", "d1"), _chunk("b", "d2"), _chunk("c", "d3")]
    assert [c.chunk_id for c in R.fuse(chunks, {})] == ["a", "b", "c"]
    assert R.fuse([], {}) == []
