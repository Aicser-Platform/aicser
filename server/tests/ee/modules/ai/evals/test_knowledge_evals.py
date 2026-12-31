"""Knowledge evals: what the model is given when two editions of one document and the company's links meet a question.

They check the code around the model (order, labels, the instruction), not how clever a model is. A real-model check
stays by hand: ask "what is the travel allowance?" with the 2023 and 2025 policies uploaded; the answer must use 2025
and, asked "what was it before?", say the 2023 figure is older.
"""

from types import SimpleNamespace

from src.modules.knowledge.ranking import fuse
from src.modules.ai.nodes.rag_retrieval_node import format_rag_context, rag_injection_note


def _chunk(cid, doc, name, text, score, meta=None):
    return SimpleNamespace(chunk_id=cid, document_id=doc, document_filename=name, content=text, score=score,
                           token_count=20, metadata=meta or {})


OLD = {"version": {"replaced_by": "d25", "replaced_by_name": "Travel Policy 2025.pdf", "how": "read"}}


def test_current_vs_old_version_the_current_edition_leads_and_the_old_one_says_so():
    # The old edition matches the words better; it must still come second, labelled, with the instruction to prefer the current.
    chunks = [_chunk("c23", "d23", "Travel Policy 2023.pdf", "Daily allowance is $40.", 0.92, OLD),
              _chunk("c25", "d25", "Travel Policy 2025.pdf", "Daily allowance is $55.", 0.88)]
    ordered = fuse(chunks, {})
    assert [c.document_id for c in ordered] == ["d25", "d23"]
    block = format_rag_context(ordered)
    assert block.index("$55") < block.index("$40")
    assert 'older_version_replaced_by="Travel Policy 2025.pdf"' in block
    assert "Answer from the current one" in rag_injection_note(block)


def test_without_older_editions_nothing_extra_is_said():
    block = format_rag_context([_chunk("c", "d", "Handbook.pdf", "Leave is 18 days.", 0.8)])
    assert "older_version" not in block and "Answer from the current one" not in rag_injection_note(block)


def test_relationships_the_department_named_in_the_question_lifts_its_own_document():
    # "Finance's travel policy": both policies read alike; the one linked to Finance in the graph comes first.
    chunks = [_chunk("s", "sales", "Sales travel.pdf", "Travel is booked by the team lead.", 0.81),
              _chunk("f", "fin", "Finance travel.pdf", "Travel is booked by the finance desk.", 0.80)]
    ordered = fuse(chunks, {"fin": 1.0})
    assert ordered[0].document_id == "fin" and ordered[0].metadata.get("graph_linked")
    # A link alone never lifts an unrelated passage past a far better text match.
    far = [_chunk("a", "a", "A.pdf", "x", 0.95), *[_chunk(f"n{i}", f"n{i}", "N.pdf", "y", 0.5) for i in range(8)],
           _chunk("z", "z", "Z.pdf", "z", 0.1)]
    assert fuse(far, {"z": 1.0})[0].document_id == "a"
