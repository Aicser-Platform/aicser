"""Find the tools that fit a need, among the few hundred a person may use.

Aicser Agent and MCP clients start with a small core set and call find_tools when a step needs
something else (a pipeline run, a catalog lineage, a slide). Ranking is by meaning (the
platform's embedding model, the same one knowledge search uses) blended with word overlap,
which keeps exact terms such as "dbt" or "lineage" decisive. Without embeddings (Community
Edition, or the model unavailable) word overlap ranks alone.

Tool texts are embedded once per process and reused; a query costs one embedding.
"""

from __future__ import annotations

import hashlib
import logging
import math
import re
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

from src.core.tool_registry import ToolSpec

logger = logging.getLogger(__name__)

SEMANTIC_WEIGHT = 0.6
_WORD = re.compile(r"[a-z0-9]+")
_STOP = frozenset("a an and are as at be by for from how i in into is it me my of on or our please show "
                  "that the their them this to up us use want we what when where which with you your".split())
_vectors: Dict[str, List[float]] = {}  # hash of a tool's text -> its embedding


def _words(text: str) -> List[str]:
    out = []
    for w in _WORD.findall((text or "").lower().replace("_", " ")):
        if w in _STOP:
            continue
        out.append(w[:-1] if len(w) > 4 and w.endswith("s") else w)  # pipelines ~ pipeline
    return out


def tool_text(spec: ToolSpec) -> str:
    return f"{spec.name.replace('__', ' ').replace('_', ' ')}. {spec.description}"


def _lexical(query_words: Sequence[str], spec: ToolSpec, idf: Dict[str, float]) -> float:
    """Word overlap, weighted by how rare each word is among the tools (IDF): "pipeline" or
    "lineage" decides, "data" or "list" (in half the tools) barely counts. A word in the tool's
    name counts double. 0..1."""
    words = set(query_words)
    if not words:
        return 0.0
    name_words = set(_words(spec.name))
    desc_words = set(_words(spec.description))
    score = possible = 0.0
    for w in words:
        weight = idf.get(w, idf.get("", 1.0))
        possible += 2.0 * weight
        if w in name_words:
            score += 2.0 * weight
        elif w in desc_words:
            score += weight
    return score / possible if possible else 0.0


def _idf(pool: Sequence[ToolSpec]) -> Dict[str, float]:
    docs = [set(_words(s.name)) | set(_words(s.description)) for s in pool]
    n = len(docs) or 1
    counts: Dict[str, int] = {}
    for words in docs:
        for w in words:
            counts[w] = counts.get(w, 0) + 1
    idf = {w: math.log(1 + n / c) for w, c in counts.items()}
    idf[""] = math.log(1 + n)  # a word no tool uses: as rare as can be
    return idf


def _cosine(a: Sequence[float], b: Sequence[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


async def _embed(texts: List[str]) -> List[Optional[List[float]]]:
    try:
        from src.shared.embedding import get_embedding_service

        # The platform model, never an organization's own key: tool texts are Aicser's, not theirs.
        return await get_embedding_service().embed_texts(texts)
    except Exception as exc:
        logger.debug("Tool search runs on words only: %s", exc)
        return [None] * len(texts)


async def _tool_vectors(specs: Sequence[ToolSpec]) -> Dict[str, List[float]]:
    keys = {s.name: hashlib.sha1(tool_text(s).encode()).hexdigest() for s in specs}
    missing = [s for s in specs if keys[s.name] not in _vectors]
    if missing:
        vectors = await _embed([tool_text(s) for s in missing])
        for spec, vec in zip(missing, vectors):
            if vec:
                _vectors[keys[spec.name]] = list(vec)
    return {s.name: _vectors[keys[s.name]] for s in specs if keys[s.name] in _vectors}


async def search_tools(query: str, specs: Iterable[ToolSpec], limit: int = 8, *,
                       by_meaning: bool = True) -> List[Tuple[ToolSpec, float]]:
    """The best matches for ``query`` (best first) with their score in 0..1. ``by_meaning`` off: by words alone, at once,
    for when the embedding service doesn't answer."""
    pool = list(specs)
    query = (query or "").strip()
    if not pool or not query:
        return []
    words = _words(query)
    idf = _idf(pool)
    lexical = {s.name: _lexical(words, s, idf) for s in pool}
    semantic: Dict[str, float] = {}
    tool_vecs = await _tool_vectors(pool) if by_meaning else {}
    if tool_vecs:
        qvec = (await _embed([query]))[0]
        if qvec:
            raw = {name: _cosine(qvec, vec) for name, vec in tool_vecs.items()}
            # Embedding similarities crowd together (every tool ~0.8–0.9); spread them over 0..1 within
            # this pool so differences in meaning weigh as much as they should.
            lo, hi = min(raw.values()), max(raw.values())
            semantic = {name: ((v - lo) / (hi - lo) if hi > lo else 0.0) for name, v in raw.items()}
    scored = []
    for spec in pool:
        if semantic:
            score = SEMANTIC_WEIGHT * semantic.get(spec.name, 0.0) + (1 - SEMANTIC_WEIGHT) * lexical[spec.name]
        else:
            score = lexical[spec.name]
        if score > 0:
            scored.append((spec, round(score, 4)))
    scored.sort(key=lambda item: (-item[1], item[0].name))
    return scored[: max(1, min(int(limit), 20))]


def describe(spec: ToolSpec) -> Dict[str, object]:
    """What a search result tells the model (or an MCP client) about one tool."""
    from src.core.tool_registry import ToolTier

    effect = {
        ToolTier.READ: "reads only",
        ToolTier.WORKSPACE: "drafts in your workspace",
        ToolTier.INTERNAL: "changes shared work (asks first)",
        ToolTier.EXTERNAL: "reaches outside the company (asks every time)",
        ToolTier.IRREVERSIBLE: "handed back to the person",
    }.get(ToolTier(int(spec.tier)), "")
    return {"name": spec.name, "description": spec.description, "effect": effect}
