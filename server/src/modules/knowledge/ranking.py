"""The final order of passages: what the text says (similarity, keywords, the reranker) fused with what the knowledge
graph knows (the passage's document is linked to the things the question names, or to the asker's department), then
the current edition before a replaced one (knowledge.versions).

Fusion is reciprocal-rank (RRF): each list votes by rank, not by score, so a graph signal can lift a passage the text
scores nearly tie on (two near-identical policy sections) without overruling a clearly better passage.
"""

from __future__ import annotations

from typing import Any, Dict, List, Sequence

from src.modules.knowledge.versions import DEMOTE, replaced

RRF_K = 60
GRAPH_WEIGHT = 0.6  # the text's order leads; the graph breaks near-ties and lifts what the question is about


def rrf(orders: Sequence[Sequence[str]], weights: Sequence[float], k: int = RRF_K) -> Dict[str, float]:
    out: Dict[str, float] = {}
    for order, weight in zip(orders, weights):
        for rank, key in enumerate(order):
            out[key] = out.get(key, 0.0) + weight / (k + rank + 1)
    return out


def fuse(chunks: List[Any], graph: Dict[str, float]) -> List[Any]:
    """Reorder ``chunks`` (already in the text's order) with ``graph`` ({document_id: 0..1}) and currentness. A replaced
    passage keeps its place in the lists but its fused score is halved, and its metadata says which document replaced
    it, so an answer can say it is an older version."""
    if not chunks:
        return chunks
    text_order = [c.chunk_id for c in chunks]
    linked = sorted((c for c in chunks if graph.get(c.document_id, 0) > 0), key=lambda c: -graph[c.document_id])
    scores = rrf([text_order, [c.chunk_id for c in linked]], [1.0, GRAPH_WEIGHT])
    for c in chunks:
        older = replaced(c.metadata)
        if older:
            scores[c.chunk_id] *= DEMOTE
            c.metadata = {**(c.metadata or {}), "older_version": True, "replaced_by_name": older}
        if graph.get(c.document_id):
            c.metadata = {**(c.metadata or {}), "graph_linked": round(graph[c.document_id], 2)}
    return sorted(chunks, key=lambda c: -scores[c.chunk_id])


async def graph_scores(session: Any, data_source_id: str, query: str, document_ids: List[str]) -> Dict[str, float]:
    """Enterprise: how strongly each document is linked to what the question names. Empty without the graph."""
    from src.core.edition import is_ee_enabled

    if not document_ids or not is_ee_enabled():
        return {}
    try:
        import importlib

        graph = importlib.import_module("src.modules.ontology.ranking")
        return await graph.document_scores(session, data_source_id, query, document_ids)
    except Exception:  # noqa: BLE001 - the text's order stands
        return {}
