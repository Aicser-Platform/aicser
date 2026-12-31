"""The final order of passages: what the text says (similarity, keywords, the reranker) adjusted by what the knowledge
graph knows (the passage's document is linked to the things the question names), then the current edition before a
replaced one (knowledge.versions).

The text's order leads. Each passage moves by places, never by scores: a graph link lifts it at most ``GRAPH_LIFT``
places (so it settles near-ties, as between two near-identical policy sections, and never overrules a clearly better
match); a replaced edition drops ``OLDER_DROP`` places and always comes after a passage of the edition that replaced it.
"""

from __future__ import annotations

from typing import Any, Dict, List

from src.modules.knowledge.versions import replaced, version_of

GRAPH_LIFT = 2.0
OLDER_DROP = 3.0


def fuse(chunks: List[Any], graph: Dict[str, float]) -> List[Any]:
    """Reorder ``chunks`` (already in the text's order) with ``graph`` ({document_id: 0..1}) and currentness. A replaced
    passage stays in the list, and its metadata says which document replaced it, so an answer can say it is older."""
    if not chunks:
        return chunks
    place: Dict[int, float] = {}
    for rank, c in enumerate(chunks):
        g = max(0.0, min(1.0, float(graph.get(c.document_id) or 0)))
        place[id(c)] = rank - GRAPH_LIFT * g
        if g:
            c.metadata = {**(c.metadata or {}), "graph_linked": round(g, 2)}
    best: Dict[str, float] = {}
    for c in chunks:
        doc = str(c.document_id)
        best[doc] = min(best.get(doc, place[id(c)]), place[id(c)])
    for c in chunks:
        older = replaced(c.metadata)
        if not older:
            continue
        newer = str(version_of(c.metadata).get("replaced_by") or "")
        place[id(c)] += OLDER_DROP
        if newer in best:
            place[id(c)] = max(place[id(c)], best[newer] + 0.5)
        c.metadata = {**(c.metadata or {}), "older_version": True, "replaced_by_name": older}
    return sorted(chunks, key=lambda c: place[id(c)])  # stable: equal places keep the text's order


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
